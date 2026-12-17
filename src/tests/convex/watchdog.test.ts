import { describe, it, expect, vi } from "vitest";

vi.mock("convex/server", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    query: vi.fn((config: any) => config),
    mutation: vi.fn((config: any) => config),
    queryGeneric: vi.fn((config: any) => config),
    mutationGeneric: vi.fn((config: any) => config),
    actionGeneric: vi.fn((config: any) => config),
    httpActionGeneric: vi.fn((config: any) => config),
    internalQueryGeneric: vi.fn((config: any) => config),
    internalMutationGeneric: vi.fn((config: any) => config),
    internalMutation: vi.fn((config: any) => config),
    internalActionGeneric: vi.fn((config: any) => config),
  };
});

import { resetStuckTasks } from "../../../convex/watchdog";
import {
  MUTATION_BATCH_SIZE,
  WATCHDOG_CONTINUATION_DELAY_MS,
} from "../../../convex/lib/batch";

const STUCK_THRESHOLD_MS = 30 * 60 * 1000;

type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
const resetStuckTasksHandler = (
  resetStuckTasks as unknown as { handler: Handler }
).handler;

interface Task {
  _id: string;
  _creationTime?: number;
  status: string;
  startedAt: number | undefined;
  retryCount: number;
  maxRetries: number;
  waitingForClarification: boolean;
  claimedBy: string | undefined;
}

function createSinglePageCtx(tasks: Task[]) {
  const patchMock = vi.fn(async () => undefined);
  const insertMock = vi.fn(async () => "log_1");
  const collectSpy = vi.fn(() => {
    throw new Error("resetStuckTasks must not call .collect()");
  });
  const paginateMock = vi.fn(async () => ({
    page: tasks,
    isDone: true,
    continueCursor: "",
  }));
  const runAfterMock = vi.fn(async () => undefined);

  const mockCtx = {
    db: {
      query: vi.fn(() => ({
        withIndex: vi.fn(() => ({
          paginate: paginateMock,
          collect: collectSpy,
        })),
      })),
      patch: patchMock,
      insert: insertMock,
    },
    scheduler: {
      runAfter: runAfterMock,
    },
  };

  return {
    mockCtx,
    patchMock,
    insertMock,
    paginateMock,
    collectSpy,
    runAfterMock,
  };
}

describe("Convex watchdog.ts - resetStuckTasks handler", () => {
  const now = Date.now();

  it("resets a stuck task to pending if retryCount < maxRetries", async () => {
    const stuckTask: Task = {
      _id: "task1",
      status: "in_progress",
      startedAt: now - STUCK_THRESHOLD_MS - 1000,
      retryCount: 0,
      maxRetries: 3,
      waitingForClarification: false,
      claimedBy: "agent1",
    };

    const { mockCtx, patchMock, insertMock, collectSpy, runAfterMock } =
      createSinglePageCtx([stuckTask]);

    await resetStuckTasksHandler(mockCtx, {});

    expect(collectSpy).not.toHaveBeenCalled();
    expect(runAfterMock).not.toHaveBeenCalled();
    expect(patchMock).toHaveBeenCalledWith("task1", {
      status: "pending",
      retryCount: 1,
      claimedBy: undefined,
      startedAt: undefined,
    });
    expect(insertMock).toHaveBeenCalledWith(
      "taskLogs",
      expect.objectContaining({
        level: "warn",
        message: expect.stringContaining("reset to pending"),
      }),
    );
  });

  it("marks a stuck task as failed if retryCount reaches maxRetries", async () => {
    const stuckTask: Task = {
      _id: "task2",
      status: "in_progress",
      startedAt: now - STUCK_THRESHOLD_MS - 1000,
      retryCount: 2,
      maxRetries: 3,
      waitingForClarification: false,
      claimedBy: "agent1",
    };

    const { mockCtx, patchMock, insertMock, collectSpy, runAfterMock } =
      createSinglePageCtx([stuckTask]);

    await resetStuckTasksHandler(mockCtx, {});

    expect(collectSpy).not.toHaveBeenCalled();
    expect(runAfterMock).not.toHaveBeenCalled();
    expect(patchMock).toHaveBeenCalledWith("task2", {
      status: "failed",
      retryCount: 3,
      endedAt: expect.any(Number),
    });
    expect(insertMock).toHaveBeenCalledWith(
      "taskLogs",
      expect.objectContaining({
        level: "error",
        message: expect.stringContaining("marked as failed"),
      }),
    );
  });

  it("ignores tasks that are not stuck", async () => {
    const recentTask: Task = {
      _id: "task3",
      status: "in_progress",
      startedAt: now - 1000,
      retryCount: 0,
      maxRetries: 3,
      waitingForClarification: false,
      claimedBy: "agent1",
    };

    const { mockCtx, patchMock, insertMock, runAfterMock } =
      createSinglePageCtx([recentTask]);

    await resetStuckTasksHandler(mockCtx, {});

    expect(patchMock).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
    expect(runAfterMock).not.toHaveBeenCalled();
  });

  it("ignores tasks waiting for clarification", async () => {
    const waitingTask: Task = {
      _id: "task4",
      status: "in_progress",
      startedAt: now - STUCK_THRESHOLD_MS - 1000,
      retryCount: 0,
      maxRetries: 3,
      waitingForClarification: true,
      claimedBy: "agent1",
    };

    const { mockCtx, patchMock, insertMock, runAfterMock } =
      createSinglePageCtx([waitingTask]);

    await resetStuckTasksHandler(mockCtx, {});

    expect(patchMock).not.toHaveBeenCalled();
    expect(insertMock).not.toHaveBeenCalled();
    expect(runAfterMock).not.toHaveBeenCalled();
  });

  it("paginates across multiple batches, self-schedules with WATCHDOG_CONTINUATION_DELAY_MS, skips healthy/unclaimed tasks safely, and executes writes concurrently", async () => {
    const tasks = new Map<string, Task & { _creationTime: number }>();
    const totalTasks = MUTATION_BATCH_SIZE * 2 + 12;
    let expectedPatchedCount = 0;

    for (let i = 0; i < totalTasks; i++) {
      // First full batch contains mostly healthy tasks to prove pagination never loops or starves later pages
      const isHealthy = i < MUTATION_BATCH_SIZE - 5;
      const isUnclaimed = !isHealthy && i % 7 === 0;
      const isWaiting = !isHealthy && !isUnclaimed && i % 11 === 0;
      if (!isHealthy && !isUnclaimed && !isWaiting) {
        expectedPatchedCount += 1;
      }

      tasks.set(`task_${String(i)}`, {
        _id: `task_${String(i)}`,
        _creationTime: 1000 + i,
        status: "in_progress",
        startedAt: isHealthy
          ? now - 1000
          : now - STUCK_THRESHOLD_MS - 60_000,
        retryCount: i % 3 === 0 ? 2 : 0,
        maxRetries: 3,
        waitingForClarification: isWaiting,
        claimedBy: isUnclaimed ? undefined : "agent_1",
      });
    }

    let inFlightWrites = 0;
    let maxConcurrentWrites = 0;
    let patchedCount = 0;
    let insertedLogsCount = 0;
    const collectSpy = vi.fn(() => {
      throw new Error("resetStuckTasks must not call .collect()");
    });

    const scheduledQueue: Array<{ delayMs: number; args: Record<string, any> }> =
      [];
    const runAfter = vi.fn(
      async (delayMs: number, _fnRef: unknown, args: Record<string, any>) => {
        scheduledQueue.push({ delayMs, args });
      },
    );

    const mockCtx = {
      db: {
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            collect: collectSpy,
            paginate: vi.fn(
              async (opts: { numItems: number; cursor: string | null }) => {
                expect(opts.numItems).toBe(MUTATION_BATCH_SIZE);
                const matching = Array.from(tasks.values())
                  .filter((t) => t.status === "in_progress")
                  .sort((a, b) => a._creationTime - b._creationTime);
                const afterCursor =
                  opts.cursor === null
                    ? matching
                    : matching.filter(
                        (t) => t._creationTime > Number(opts.cursor),
                      );
                const page = afterCursor
                  .slice(0, opts.numItems)
                  .map((t) => ({ ...t }));
                const isDone = afterCursor.length <= opts.numItems;
                const continueCursor =
                  page.length > 0
                    ? String(page[page.length - 1]._creationTime)
                    : (opts.cursor ?? "");
                return { page, isDone, continueCursor };
              },
            ),
          })),
        })),
        patch: vi.fn(async (id: string, data: Record<string, unknown>) => {
          inFlightWrites += 1;
          maxConcurrentWrites = Math.max(maxConcurrentWrites, inFlightWrites);
          await new Promise((resolve) => setTimeout(resolve, 0));
          try {
            const existing = tasks.get(id);
            if (existing) {
              tasks.set(id, { ...existing, ...data });
            }
            patchedCount += 1;
          } finally {
            inFlightWrites -= 1;
          }
        }),
        insert: vi.fn(async () => {
          inFlightWrites += 1;
          maxConcurrentWrites = Math.max(maxConcurrentWrites, inFlightWrites);
          await new Promise((resolve) => setTimeout(resolve, 0));
          try {
            insertedLogsCount += 1;
            return `log_${String(insertedLogsCount)}`;
          } finally {
            inFlightWrites -= 1;
          }
        }),
      },
      scheduler: {
        runAfter,
      },
    };

    let invocations = 0;
    let nextArgs: Record<string, any> | undefined = {};
    while (nextArgs !== undefined) {
      invocations += 1;
      await resetStuckTasksHandler(mockCtx, nextArgs);
      const next = scheduledQueue.shift();
      if (next) {
        expect(next.delayMs).toBe(WATCHDOG_CONTINUATION_DELAY_MS);
        nextArgs = next.args;
      } else {
        nextArgs = undefined;
      }
    }

    expect(collectSpy).not.toHaveBeenCalled();
    expect(invocations).toBe(3);
    expect(runAfter).toHaveBeenCalledTimes(2);
    expect(patchedCount).toBe(expectedPatchedCount);
    expect(insertedLogsCount).toBe(patchedCount);
    expect(maxConcurrentWrites).toBeGreaterThan(1);

    // Every stuck eligible task in later pages was processed (no starvation)
    const remainingStuckEligible = Array.from(tasks.values()).filter(
      (t) =>
        t.status === "in_progress" &&
        !t.waitingForClarification &&
        Boolean(t.claimedBy) &&
        Boolean(t.startedAt) &&
        now - (t.startedAt ?? 0) > STUCK_THRESHOLD_MS,
    );
    expect(remainingStuckEligible).toHaveLength(0);
  });
});
