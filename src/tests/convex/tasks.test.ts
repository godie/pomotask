import { describe, it, expect, vi } from "vitest";

// Mock the Convex server module (preserving schema/table helpers for @convex-dev/auth/server)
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

interface MockTask {
  _id: string;
  projectId: string;
  ownerUserId: string;
  title: string;
  description?: string;
  type: string;
  status: string;
  retryCount: number;
  maxRetries: number;
  claimedBy?: string;
  waitingForClarification: boolean;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
}

describe("Convex queries in tasks.ts", () => {
  describe("listByProject", () => {
    it("returns all tasks for a given projectId", async () => {
      const mockTasks: MockTask[] = [
        {
          _id: "task1",
          projectId: "project1",
          ownerUserId: "user1",
          title: "Task 1",
          type: "coding",
          status: "pending",
          retryCount: 0,
          maxRetries: 3,
          waitingForClarification: false,
          createdAt: Date.now(),
        },
        {
          _id: "task2",
          projectId: "project1",
          ownerUserId: "user1",
          title: "Task 2",
          type: "coding",
          status: "completed",
          retryCount: 0,
          maxRetries: 3,
          waitingForClarification: false,
          createdAt: Date.now(),
        },
      ];

      const mockQuery = vi.fn(() => ({
        filter: vi.fn(() => ({
          take: vi.fn().mockResolvedValue(mockTasks),
        })),
      }));

      const mockCtx = {
        db: {
          query: mockQuery,
        },
      };

      const handler = async (ctx: any, args: { projectId: string }) => {
        return await ctx.db
          .query("tasks")
          .filter((q: any) => q.eq(q.field("projectId"), args.projectId))
          .take(100);
      };

      const result = await handler(mockCtx, { projectId: "project1" });

      expect(result).toHaveLength(2);
      expect(result[0].projectId).toBe("project1");
    });

    it("returns empty array when no tasks for project", async () => {
      const mockCtx = {
        db: {
          query: vi.fn(() => ({
            filter: vi.fn(() => ({
              take: vi.fn().mockResolvedValue([]),
            })),
          })),
        },
      };

      const handler = async (ctx: any, args: { projectId: string }) => {
        return await ctx.db
          .query("tasks")
          .filter((q: any) => q.eq(q.field("projectId"), args.projectId))
          .take(100);
      };

      const result = await handler(mockCtx, { projectId: "nonexistent" });
      expect(result).toEqual([]);
    });
  });

  describe("listByStatus", () => {
    it("returns all tasks with a given status", async () => {
      const mockTasks: MockTask[] = [
        {
          _id: "task1",
          projectId: "project1",
          ownerUserId: "user1",
          title: "Task 1",
          type: "coding",
          status: "in_progress",
          retryCount: 0,
          maxRetries: 3,
          waitingForClarification: false,
          createdAt: Date.now(),
        },
      ];

      const mockCtx = {
        db: {
          query: vi.fn(() => ({
            filter: vi.fn(() => ({
              take: vi.fn().mockResolvedValue(mockTasks),
            })),
          })),
        },
      };

      const handler = async (ctx: any, args: { status: string }) => {
        return await ctx.db
          .query("tasks")
          .filter((q: any) => q.eq(q.field("status"), args.status))
          .take(100);
      };

      const result = await handler(mockCtx, { status: "in_progress" });
      expect(result).toHaveLength(1);
      expect(result[0].status).toBe("in_progress");
    });
  });

  describe("getTask", () => {
    it("returns task when found", async () => {
      const mockTask: MockTask = {
        _id: "task123",
        projectId: "project1",
        ownerUserId: "user1",
        title: "Test Task",
        type: "coding",
        status: "pending",
        retryCount: 0,
        maxRetries: 3,
        waitingForClarification: false,
        createdAt: Date.now(),
      };

      const mockCtx = {
        db: {
          get: vi.fn().mockResolvedValue(mockTask),
        },
      };

      const handler = async (ctx: any, args: { taskId: string }) => {
        return await ctx.db.get(args.taskId);
      };

      const result = await handler(mockCtx, { taskId: "task123" });
      expect(result).toEqual(mockTask);
    });

    it("returns null when task not found", async () => {
      const mockCtx = {
        db: {
          get: vi.fn().mockResolvedValue(null),
        },
      };

      const handler = async (ctx: any, args: { taskId: string }) => {
        return await ctx.db.get(args.taskId);
      };

      const result = await handler(mockCtx, { taskId: "nonexistent" });
      expect(result).toBeNull();
    });
  });
});

import {
  MAX_ESTIMATED_POMODOROS,
  assertValidEstimatedPomodoros,
  canAccessTask,
  canAccessPomotaskTask,
  claimTask,
  createTask,
  createPomotaskTask,
  updatePomotaskTask,
  deletePomotaskTask,
  splitPomotaskTask,
  completePomotaskPomodoro,
  completeTask,
  failTask,
  reportProgress,
  listByProject,
  migrateUserTask,
  listAllPomotaskTasks,
  listPomotaskTasksByProject,
  getPomotaskTask,
  backfillTaskOwners,
} from "../../../convex/tasks";
import { MUTATION_BATCH_SIZE } from "../../../convex/lib/batch";
import {
  MAX_EXTERNAL_ID_LENGTH,
  MAX_TASK_COMMIT_SHA_LENGTH,
  MAX_TASK_DESCRIPTION_LENGTH,
  MAX_TASK_FAIL_REASON_LENGTH,
  MAX_TASK_LOG_MESSAGE_LENGTH,
  MAX_TASK_PR_URL_LENGTH,
  MAX_TASK_RESULT_PAYLOAD_LENGTH,
  MAX_TASK_RESULT_TYPE_LENGTH,
  MAX_TASK_TITLE_LENGTH,
  MAX_TASK_TYPE_LENGTH,
  POMOTASK_STATUSES,
} from "../../../convex/lib/validation";
import { migrateUserProject } from "../../../convex/projects";
import { resetStuckTasks } from "../../../convex/watchdog";

describe("canAccessTask", () => {
  it("allows the owner", () => {
    expect(canAccessTask("user-1", "user-1")).toBe(true);
  });
  it("denies a different user", () => {
    expect(canAccessTask("user-1", "user-2")).toBe(false);
  });
  it("denies ownerless tasks (fail-closed)", () => {
    expect(canAccessTask(undefined, "user-1")).toBe(false);
    expect(canAccessTask(undefined, "user_bob")).toBe(false);
    expect(canAccessTask("", "user-1")).toBe(false);
  });
});

describe("canAccessPomotaskTask", () => {
  it("allows a pomotask owned by the caller", () => {
    expect(
      canAccessPomotaskTask({ type: "pomotask", ownerUserId: "user-1" }, "user-1"),
    ).toBe(true);
  });
  it("denies an ownerless pomotask (fail-closed)", () => {
    expect(canAccessPomotaskTask({ type: "pomotask" }, "user-1")).toBe(false);
    expect(canAccessPomotaskTask({ type: "pomotask" }, "user_bob")).toBe(false);
  });
  it("denies a pomotask owned by a different user", () => {
    expect(
      canAccessPomotaskTask({ type: "pomotask", ownerUserId: "user-1" }, "user-2"),
    ).toBe(false);
  });
  it("denies a non-pomotask (agent) task even for its owner", () => {
    expect(
      canAccessPomotaskTask({ type: "coding", ownerUserId: "user-1" }, "user-1"),
    ).toBe(false);
  });
  it("denies a task with an undefined type", () => {
    expect(canAccessPomotaskTask({ ownerUserId: "user-1" }, "user-1")).toBe(false);
    expect(canAccessPomotaskTask({}, "user-1")).toBe(false);
  });
  it("denies a null task", () => {
    expect(canAccessPomotaskTask(null, "user-1")).toBe(false);
  });
});

describe("pomotask handler guards", () => {
  type Handler = (ctx: unknown, args: Record<string, unknown>) => Promise<unknown>;
  const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

  function mockCtx(task: unknown, userId: string | null = "user-1") {
    return {
      auth: {
        getUserIdentity: vi.fn(async () =>
          userId ? { subject: `${userId}|session-1` } : null,
        ),
      },
      db: {
        get: vi.fn(async () => task),
        patch: vi.fn(async () => undefined),
        insert: vi.fn(async () => "session-1"),
        delete: vi.fn(async () => undefined),
        normalizeId: vi.fn((tableName: string, id: string) =>
          tableName === "tasks" && /^[a-z0-9_]+$/i.test(id) ? id : null,
        ),
      },
    };
  }

  it("updatePomotaskTask rejects an agent task even when ownerless", async () => {
    const ctx = mockCtx({ type: "coding", status: "pending" });
    await expect(
      handlerOf(updatePomotaskTask)(ctx, {
        taskId: "t1",
        status: "in_progress",
      }),
    ).rejects.toThrow("Not authorized");
    expect(ctx.db.patch).not.toHaveBeenCalled();
  });

  it("updatePomotaskTask rejects unauthenticated callers", async () => {
    const ctx = mockCtx({ type: "pomotask", status: "pending" }, null);
    await expect(
      handlerOf(updatePomotaskTask)(ctx, {
        taskId: "t1",
        status: "in_progress",
      }),
    ).rejects.toThrow("Not authenticated");
    expect(ctx.db.patch).not.toHaveBeenCalled();
  });

  it("updatePomotaskTask rejects an ownerless pomotask without claiming ownership", async () => {
    const ctx = mockCtx({ type: "pomotask", status: "pending" });
    await expect(
      handlerOf(updatePomotaskTask)(ctx, {
        taskId: "t1",
        status: "in_progress",
      }),
    ).rejects.toThrow("Not authorized");
    expect(ctx.db.patch).not.toHaveBeenCalled();
  });

  it("updatePomotaskTask updates an owned pomotask without patching ownerUserId", async () => {
    const ctx = mockCtx({
      type: "pomotask",
      ownerUserId: "user-1",
      status: "pending",
    });
    await handlerOf(updatePomotaskTask)(ctx, {
      taskId: "t1",
      status: "in_progress",
    });
    expect(ctx.db.patch).toHaveBeenCalledWith("t1", { status: "in_progress" });
  });

  it("updatePomotaskTask clears completedAt when null is sent", async () => {
    const ctx = mockCtx({
      type: "pomotask",
      ownerUserId: "user-1",
      status: "completed",
      completedAt: 123,
    });
    await handlerOf(updatePomotaskTask)(ctx, {
      taskId: "t1",
      status: "pending",
      completedAt: null,
    });
    expect(ctx.db.patch).toHaveBeenCalledWith("t1", {
      status: "pending",
      completedAt: undefined,
    });
  });

  it("createPomotaskTask creates a standalone task when projectId is absent", async () => {
    const ctx = mockCtx(null);
    const id = await handlerOf(createPomotaskTask)(ctx, {
      title: "Standalone",
      estimatedPomodoros: 2,
    });
    expect(ctx.db.get).not.toHaveBeenCalled();
    expect(ctx.db.insert).toHaveBeenCalledWith("tasks", {
      ownerUserId: "user-1",
      title: "Standalone",
      type: "pomotask",
      status: "pending",
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: expect.any(Number),
      estimatedPomodoros: 2,
      realPomodoros: 0,
    });
    expect(id).toBe("session-1");
  });

  it("splitPomotaskTask splits into two parts with ceil/remainder estimates", async () => {
    const ctx = mockCtx({
      type: "pomotask",
      projectId: "proj-1",
      ownerUserId: "user-1",
      title: "Big task",
      status: "pending",
      estimatedPomodoros: 7,
    });
    await handlerOf(splitPomotaskTask)(ctx, { taskId: "t1" });
    expect(ctx.db.insert).toHaveBeenCalledTimes(2);
    expect(ctx.db.insert).toHaveBeenNthCalledWith(
      1,
      "tasks",
      expect.objectContaining({
        projectId: "proj-1",
        ownerUserId: "user-1",
        title: "Big task (Part 1)",
        estimatedPomodoros: 4,
        parentTaskId: "t1",
      }),
    );
    expect(ctx.db.insert).toHaveBeenNthCalledWith(
      2,
      "tasks",
      expect.objectContaining({
        title: "Big task (Part 2)",
        estimatedPomodoros: 3,
        parentTaskId: "t1",
      }),
    );
  });

  it("deletePomotaskTask rejects an ownerless pomotask without deleting", async () => {
    const ctx = mockCtx({ type: "pomotask", status: "pending" });
    await expect(
      handlerOf(deletePomotaskTask)(ctx, { taskId: "t1" }),
    ).rejects.toThrow("Not authorized");
    expect(ctx.db.delete).not.toHaveBeenCalled();
  });

  it("splitPomotaskTask rejects an ownerless pomotask without mutating", async () => {
    const ctx = mockCtx({
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: 3,
    });
    await expect(
      handlerOf(splitPomotaskTask)(ctx, { taskId: "t1" }),
    ).rejects.toThrow("Not authorized");
    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();
  });

  it("splitPomotaskTask keeps parent ownerUserId immutable and assigns task owner to subtasks", async () => {
    const ctx = mockCtx({
      type: "pomotask",
      projectId: "proj-1",
      ownerUserId: "user-1",
      title: "Big task",
      status: "pending",
      estimatedPomodoros: 2,
    });
    await handlerOf(splitPomotaskTask)(ctx, { taskId: "t1" });
    expect(ctx.db.patch).toHaveBeenCalledWith("t1", { status: "divided" });
    expect(ctx.db.insert).toHaveBeenCalledTimes(2);
    expect(ctx.db.insert).toHaveBeenCalledWith(
      "tasks",
      expect.objectContaining({ ownerUserId: "user-1", parentTaskId: "t1" }),
    );
  });

  it("completePomotaskPomodoro rejects an agent task without writes", async () => {
    const ctx = mockCtx({ type: "coding", status: "pending", realPomodoros: 0 });
    await expect(
      handlerOf(completePomotaskPomodoro)(ctx, {
        taskId: "t1",
        startedAt: 0,
        durationSeconds: 1500,
      }),
    ).rejects.toThrow("Not authorized");
    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();
  });

  it("completePomotaskPomodoro rejects an ownerless pomotask without writes", async () => {
    const ctx = mockCtx({ type: "pomotask", status: "pending", realPomodoros: 0 });
    await expect(
      handlerOf(completePomotaskPomodoro)(ctx, {
        taskId: "t1",
        startedAt: 0,
        durationSeconds: 1500,
      }),
    ).rejects.toThrow("Not authorized");
    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();
  });

  it("completePomotaskPomodoro updates owned task without patching ownerUserId", async () => {
    const ctx = mockCtx({
      type: "pomotask",
      ownerUserId: "user-1",
      status: "pending",
      realPomodoros: 1,
    });
    await handlerOf(completePomotaskPomodoro)(ctx, {
      taskId: "t1",
      startedAt: 100,
      durationSeconds: 1500,
    });
    expect(ctx.db.patch).toHaveBeenCalledWith("t1", {
      realPomodoros: 2,
      updatedAt: expect.any(Number),
    });
    expect(ctx.db.insert).toHaveBeenCalledWith(
      "sessions",
      expect.objectContaining({
        taskId: "t1",
        ownerUserId: "user-1",
        type: "focus",
      }),
    );
  });

  it("getPomotaskTask returns null for an ownerless pomotask", async () => {
    const ctx = mockCtx({ type: "pomotask", status: "pending" });
    const result = await handlerOf(getPomotaskTask)(ctx, { taskId: "t1" });
    expect(result).toBeNull();
  });

  it("getPomotaskTask returns null without calling db.get when normalizeId rejects a malformed id", async () => {
    const ctx = mockCtx({
      type: "pomotask",
      ownerUserId: "user-1",
      status: "pending",
    });
    const result = await handlerOf(getPomotaskTask)(ctx, {
      taskId: "not-an-id",
    });
    expect(result).toBeNull();
    expect(ctx.db.normalizeId).toHaveBeenCalledWith("tasks", "not-an-id");
    expect(ctx.db.normalizeId).toHaveReturnedWith(null);
    expect(ctx.db.get).not.toHaveBeenCalled();
  });
});

describe("agent progress + watchdog guard", () => {
  const handlerOf = (fn: unknown) =>
    (fn as { handler: (ctx: unknown, args: Record<string, unknown>) => Promise<unknown> }).handler;

  it("reportProgress refreshes startedAt for the claiming agent", async () => {
    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async (id: string) =>
          id === "t1"
            ? { _id: "t1", ownerUserId: "user-1", claimedBy: "agent-1" }
            : { _id: "agent-1", ownerUserId: "user-1" },
        ),
        patch: vi.fn(async () => undefined),
        insert: vi.fn(async () => "log-1"),
      },
    };
    await handlerOf(reportProgress)(ctx, {
      taskId: "t1",
      agentId: "agent-1",
      message: "halfway",
      level: "info",
    });
    expect(ctx.db.patch).toHaveBeenCalledWith("t1", {
      startedAt: expect.any(Number),
    });
  });

  it("reportProgress rejects a different agent without writing logs or refreshing startedAt", async () => {
    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async (id: string) =>
          id === "t1"
            ? { _id: "t1", ownerUserId: "user-1", claimedBy: "agent-2" }
            : { _id: "agent-1", ownerUserId: "user-1" },
        ),
        patch: vi.fn(async () => undefined),
        insert: vi.fn(async () => "log-1"),
      },
    };
    await expect(
      handlerOf(reportProgress)(ctx, {
        taskId: "t1",
        agentId: "agent-1",
        message: "halfway",
        level: "info",
      }),
    ).rejects.toThrow("Not authorized");
    expect(ctx.db.insert).not.toHaveBeenCalled();
    expect(ctx.db.patch).not.toHaveBeenCalled();
  });

  it("watchdog skips stuck tasks with no claiming agent", async () => {
    const stuck = {
      _id: "t1",
      status: "in_progress",
      waitingForClarification: false,
      claimedBy: undefined,
      startedAt: Date.now() - 31 * 60 * 1000,
      retryCount: 0,
      maxRetries: 3,
    };
    const ctx = {
      db: {
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            paginate: vi.fn(async () => ({
              page: [stuck],
              isDone: true,
              continueCursor: "",
            })),
          })),
        })),
        patch: vi.fn(async () => undefined),
        insert: vi.fn(async () => "log-1"),
      },
      scheduler: {
        runAfter: vi.fn(async () => undefined),
      },
    };
    await handlerOf(resetStuckTasks)(ctx, {});
    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();
    expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
  });
});

describe("migration dedupe by externalId", () => {
  const handlerOf = (fn: unknown) =>
    (fn as { handler: (ctx: unknown, args: Record<string, unknown>) => Promise<unknown> }).handler;

  function dedupeCtx(existing: unknown) {
    const withIndex = vi.fn(() => ({
      first: vi.fn(async () => existing),
    }));
    return {
      withIndex,
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async () => ({ _id: "p1", ownerUserId: "user-1" })),
        query: vi.fn(() => ({
          withIndex,
        })),
        insert: vi.fn(async () => "new-id"),
      },
    };
  }

  it("migrateUserTask returns the existing doc instead of inserting a duplicate", async () => {
    const ctx = dedupeCtx({ _id: "existing-task" });
    const result = await handlerOf(migrateUserTask)(ctx, {
      projectId: "p1",
      ownerUserId: "user-1",
      externalId: "dexie-task-1",
      title: "T",
      estimatedPomodoros: 2,
      realPomodoros: 0,
      status: "pending",
      createdAt: 1000,
    });
    expect(result).toBe("existing-task");
    expect(ctx.withIndex).toHaveBeenCalledWith(
      "by_owner_externalId",
      expect.any(Function),
    );
    expect(ctx.db.insert).not.toHaveBeenCalled();
  });

  it("migrateUserTask inserts a standalone task when projectId is absent", async () => {
    const ctx = dedupeCtx(null);
    const result = await handlerOf(migrateUserTask)(ctx, {
      ownerUserId: "user-1",
      title: "Standalone",
      estimatedPomodoros: 2,
      realPomodoros: 0,
      status: "pending",
      createdAt: 1000,
    });
    expect(result).toBe("new-id");
    expect(ctx.db.get).not.toHaveBeenCalled();
    expect(ctx.db.insert).toHaveBeenCalledWith(
      "tasks",
      expect.not.objectContaining({ projectId: expect.anything() }),
    );
  });

  it("migrateUserProject returns the existing doc instead of inserting a duplicate", async () => {
    const ctx = dedupeCtx({ _id: "existing-project" });
    const result = await handlerOf(migrateUserProject)(ctx, {
      ownerUserId: "user-1",
      externalId: "dexie-project-1",
      name: "P",
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(result).toBe("existing-project");
    expect(ctx.withIndex).toHaveBeenCalledWith(
      "by_owner_externalId",
      expect.any(Function),
    );
    expect(ctx.db.insert).not.toHaveBeenCalled();
  });
});

describe("listAllPomotaskTasks and listPomotaskTasksByProject handlers", () => {
  const handlerOf = (fn: unknown) =>
    (fn as { handler: (ctx: unknown, args: Record<string, unknown>) => Promise<unknown> }).handler;

  function listCtx(owned: unknown[], userId: string | null = "user-1") {
    const withIndex = vi.fn(() => ({
      filter: vi.fn(() => ({
        order: vi.fn(() => ({ take: vi.fn(async () => owned) })),
      })),
    }));
    return {
      withIndex,
      auth: {
        getUserIdentity: vi.fn(async () =>
          userId ? { subject: `${userId}|session-1` } : null,
        ),
      },
      db: {
        query: vi.fn(() => ({ withIndex })),
      },
    };
  }

  it("listAllPomotaskTasks queries only by_owner for the caller (no legacy scan)", async () => {
    const owned = [
      { _id: "a", _creationTime: 200, title: "owned-a", ownerUserId: "user-1" },
      { _id: "b", _creationTime: 100, title: "owned-b", ownerUserId: "user-1" },
    ];
    const ctx = listCtx(owned);
    const result = (await handlerOf(listAllPomotaskTasks)(ctx, {})) as Array<{
      _id: string;
      title: string;
    }>;
    expect(ctx.db.query).toHaveBeenCalledTimes(1);
    expect(ctx.withIndex).toHaveBeenCalledWith("by_owner", expect.any(Function));
    expect(result.map((d) => d._id)).toEqual(["a", "b"]);
  });

  it("listAllPomotaskTasks returns [] and never queries when unauthenticated", async () => {
    const ctx = listCtx([], null);
    const result = await handlerOf(listAllPomotaskTasks)(ctx, {});
    expect(result).toEqual([]);
    expect(ctx.db.query).not.toHaveBeenCalled();
  });

  it("listPomotaskTasksByProject queries only by_owner for the caller (no legacy scan)", async () => {
    const owned = [
      {
        _id: "a",
        _creationTime: 200,
        projectId: "proj-1",
        ownerUserId: "user-1",
        title: "owned-a",
      },
    ];
    const ctx = listCtx(owned);
    const result = (await handlerOf(listPomotaskTasksByProject)(ctx, {
      projectId: "proj-1",
    })) as Array<{ _id: string }>;
    expect(ctx.db.query).toHaveBeenCalledTimes(1);
    expect(ctx.withIndex).toHaveBeenCalledWith("by_owner", expect.any(Function));
    expect(result.map((d) => d._id)).toEqual(["a"]);
  });

  it("listPomotaskTasksByProject returns [] when unauthenticated or projectId is skip", async () => {
    const unauthCtx = listCtx([], null);
    expect(
      await handlerOf(listPomotaskTasksByProject)(unauthCtx, {
        projectId: "proj-1",
      }),
    ).toEqual([]);
    expect(unauthCtx.db.query).not.toHaveBeenCalled();

    const skipCtx = listCtx([]);
    expect(
      await handlerOf(listPomotaskTasksByProject)(skipCtx, {
        projectId: "skip",
      }),
    ).toEqual([]);
    expect(skipCtx.db.query).not.toHaveBeenCalled();
  });
});

describe("fail-closed tenant isolation and backfillTaskOwners migration", () => {
  type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
  const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

  type MemDoc = Record<string, any> & { _id: string; _creationTime: number };

  function createMemoryDb() {
    let seq = 1;
    const tables = new Map<string, Map<string, MemDoc>>();
    const idToTable = new Map<string, string>();

    function getTable(name: string) {
      let table = tables.get(name);
      if (!table) {
        table = new Map<string, MemDoc>();
        tables.set(name, table);
      }
      return table;
    }

    function makeQuery(docs: MemDoc[]) {
      const predicates: Array<(doc: MemDoc) => boolean> = [];
      let desc = false;

      const evalExpr = (doc: MemDoc, expr: any): any => {
        if (expr && typeof expr === "object" && "__op" in expr) {
          if (expr.__op === "field") return doc[expr.name];
          if (expr.__op === "eq") {
            return evalExpr(doc, expr.a) === evalExpr(doc, expr.b);
          }
          if (expr.__op === "and") {
            return expr.args.every((sub: any) => Boolean(evalExpr(doc, sub)));
          }
        }
        return expr;
      };

      const qExpr = {
        field: (name: string) => ({ __op: "field", name }),
        eq: (a: any, b: any) => ({ __op: "eq", a, b }),
        and: (...args: any[]) => ({ __op: "and", args }),
      };

      const run = () => {
        let rows = docs.filter((d) => predicates.every((p) => p(d)));
        if (desc) {
          rows = [...rows].sort((a, b) => b._creationTime - a._creationTime);
        }
        return rows.map((d) => ({ ...d }));
      };

      const builder: any = {
        withIndex: (_name: string, fn: (q: any) => any) => {
          const checks: Array<{ field: string; value: any }> = [];
          const indexQ: any = {
            eq: (field: string, value: any) => {
              checks.push({ field, value });
              return indexQ;
            },
          };
          fn(indexQ);
          predicates.push((doc) =>
            checks.every(({ field, value }) => doc[field] === value),
          );
          return builder;
        },
        filter: (fn: (q: any) => any) => {
          const expr = fn(qExpr);
          predicates.push((doc) => Boolean(evalExpr(doc, expr)));
          return builder;
        },
        order: (dir: "asc" | "desc") => {
          desc = dir === "desc";
          return builder;
        },
        take: async (n: number) => run().slice(0, n),
        paginate: async (opts: { numItems: number; cursor: string | null }) => {
          const allMatching = run();
          const filtered =
            opts.cursor === null
              ? allMatching
              : allMatching.filter(
                  (doc) => doc._creationTime > Number(opts.cursor),
                );
          const page = filtered.slice(0, opts.numItems);
          const isDone = filtered.length <= opts.numItems;
          const continueCursor =
            page.length > 0
              ? String(page[page.length - 1]._creationTime)
              : (opts.cursor ?? "");
          return { page, isDone, continueCursor };
        },
        collect: async () => run(),
        first: async () => run()[0] ?? null,
      };

      return builder;
    }

    return {
      seed: (tableName: string, id: string, doc: Record<string, any>) => {
        const record: MemDoc = {
          ...doc,
          _id: id,
          _creationTime: Date.now() + seq++,
        };
        getTable(tableName).set(id, record);
        idToTable.set(id, tableName);
        return id;
      },
      insert: async (tableName: string, doc: Record<string, any>) => {
        const id = `${tableName}_${String(seq++)}`;
        const record: MemDoc = {
          ...doc,
          _id: id,
          _creationTime: Date.now() + seq,
        };
        getTable(tableName).set(id, record);
        idToTable.set(id, tableName);
        return id;
      },
      get: async (id: string) => {
        const tableName = idToTable.get(id);
        if (!tableName) return null;
        const doc = getTable(tableName).get(id);
        return doc ? { ...doc } : null;
      },
      patch: async (id: string, patch: Record<string, any>) => {
        const tableName = idToTable.get(id);
        if (!tableName) throw new Error(`Document ${id} not found`);
        const table = getTable(tableName);
        const current = table.get(id);
        if (!current) throw new Error(`Document ${id} not found`);
        table.set(id, { ...current, ...patch });
      },
      delete: async (id: string) => {
        const tableName = idToTable.get(id);
        if (!tableName) return;
        getTable(tableName).delete(id);
        idToTable.delete(id);
      },
      normalizeId: (tableName: string, id: string) => {
        return idToTable.get(id) === tableName ? id : null;
      },
      query: (tableName: string) => makeQuery([...getTable(tableName).values()]),
    };
  }

  function makeCtx(db: ReturnType<typeof createMemoryDb>, userId: string | null) {
    return {
      auth: {
        getUserIdentity: async () =>
          userId ? { subject: `${userId}|session-1` } : null,
      },
      db,
    };
  }

  it("blocks user_bob from reading, hijacking, splitting, completing, or deleting user_alice's ownerless legacy tasks", async () => {
    const db = createMemoryDb();
    db.seed("projects", "proj_alice_1", {
      ownerUserId: "user_alice",
      name: "Alice Project",
    });
    db.seed("tasks", "task_legacy_1", {
      projectId: "proj_alice_1",
      ownerUserId: undefined,
      title: "Alice Legacy 1",
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: 3,
      realPomodoros: 0,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 1000,
    });
    db.seed("tasks", "task_legacy_2", {
      projectId: "proj_alice_1",
      ownerUserId: undefined,
      title: "Alice Legacy 2",
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: 2,
      realPomodoros: 0,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 2000,
    });

    const bobCtx = makeCtx(db, "user_bob");

    // List queries must NOT include ownerless tasks
    const bobList = await handlerOf(listAllPomotaskTasks)(bobCtx, {});
    expect(bobList.map((t: any) => t._id)).not.toContain("task_legacy_1");
    expect(bobList).toEqual([]);

    const bobProjectList = await handlerOf(listPomotaskTasksByProject)(bobCtx, {
      projectId: "proj_alice_1",
    });
    expect(bobProjectList).toEqual([]);

    // Single-task get must return null
    expect(
      await handlerOf(getPomotaskTask)(bobCtx, { taskId: "task_legacy_1" }),
    ).toBeNull();

    // Update must throw "Not authorized" and leave ownerUserId & title unchanged
    await expect(
      handlerOf(updatePomotaskTask)(bobCtx, {
        taskId: "task_legacy_1",
        title: "CANARY_HIJACKED",
      }),
    ).rejects.toThrow("Not authorized");
    const task1AfterUpdate = await db.get("task_legacy_1");
    expect(task1AfterUpdate?.ownerUserId).toBeUndefined();
    expect(task1AfterUpdate?.title).toBe("Alice Legacy 1");

    // Split must throw "Not authorized" and leave task unchanged
    await expect(
      handlerOf(splitPomotaskTask)(bobCtx, { taskId: "task_legacy_1" }),
    ).rejects.toThrow("Not authorized");
    expect((await db.get("task_legacy_1"))?.status).toBe("pending");

    // Complete pomodoro must throw "Not authorized" and leave task unchanged
    await expect(
      handlerOf(completePomotaskPomodoro)(bobCtx, {
        taskId: "task_legacy_1",
        startedAt: 1000,
        durationSeconds: 1500,
      }),
    ).rejects.toThrow("Not authorized");
    expect((await db.get("task_legacy_1"))?.realPomodoros).toBe(0);

    // Delete must throw "Not authorized" and leave task_legacy_2 intact
    await expect(
      handlerOf(deletePomotaskTask)(bobCtx, { taskId: "task_legacy_2" }),
    ).rejects.toThrow("Not authorized");
    expect(await db.get("task_legacy_2")).not.toBeNull();
  });

  it("backfillTaskOwners populates ownerUserId from parent project, skips orphaned rows, is idempotent, and restores owner access", async () => {
    const db = createMemoryDb();
    db.seed("projects", "proj_alice_1", {
      ownerUserId: "user_alice",
      name: "Alice Project",
    });
    db.seed("tasks", "task_legacy_1", {
      projectId: "proj_alice_1",
      ownerUserId: undefined,
      title: "Alice Legacy 1",
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: 2,
      realPomodoros: 0,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 1000,
    });
    db.seed("tasks", "task_legacy_2", {
      projectId: "proj_alice_1",
      ownerUserId: undefined,
      title: "Alice Legacy 2",
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: 1,
      realPomodoros: 0,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 2000,
    });
    db.seed("tasks", "task_orphan", {
      projectId: "proj_missing",
      ownerUserId: undefined,
      title: "Orphaned Task",
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: 1,
      realPomodoros: 0,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 3000,
    });
    db.seed("tasks", "task_already_owned", {
      projectId: "proj_alice_1",
      ownerUserId: "user_alice",
      title: "Already Owned",
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: 1,
      realPomodoros: 0,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 4000,
    });

    const internalCtx = { db };
    const firstRun = await handlerOf(backfillTaskOwners)(internalCtx, {});
    expect(firstRun).toEqual({
      scanned: 3,
      updated: 2,
      skipped: 1,
      skippedTaskIds: ["task_orphan"],
    });

    expect((await db.get("task_legacy_1"))?.ownerUserId).toBe("user_alice");
    expect((await db.get("task_legacy_2"))?.ownerUserId).toBe("user_alice");
    expect((await db.get("task_orphan"))?.ownerUserId).toBeUndefined();

    // Idempotent second run updates 0 rows and still flags only the orphan
    const secondRun = await handlerOf(backfillTaskOwners)(internalCtx, {});
    expect(secondRun).toEqual({
      scanned: 1,
      updated: 0,
      skipped: 1,
      skippedTaskIds: ["task_orphan"],
    });

    // After backfill, Alice sees and can manage her legacy tasks
    const aliceCtx = makeCtx(db, "user_alice");
    const aliceTasks = await handlerOf(listAllPomotaskTasks)(aliceCtx, {});
    expect(aliceTasks.map((t: any) => t._id).sort()).toEqual([
      "task_already_owned",
      "task_legacy_1",
      "task_legacy_2",
    ]);

    const aliceProjectTasks = await handlerOf(listPomotaskTasksByProject)(
      aliceCtx,
      { projectId: "proj_alice_1" },
    );
    expect(aliceProjectTasks.map((t: any) => t._id).sort()).toEqual([
      "task_already_owned",
      "task_legacy_1",
      "task_legacy_2",
    ]);

    expect(
      (await handlerOf(getPomotaskTask)(aliceCtx, { taskId: "task_legacy_1" }))
        ?._id,
    ).toBe("task_legacy_1");

    await handlerOf(updatePomotaskTask)(aliceCtx, {
      taskId: "task_legacy_1",
      title: "Alice Updated",
    });
    expect((await db.get("task_legacy_1"))?.title).toBe("Alice Updated");

    // Bob is still completely blocked
    const bobCtx = makeCtx(db, "user_bob");
    expect(await handlerOf(listAllPomotaskTasks)(bobCtx, {})).toEqual([]);
    await expect(
      handlerOf(updatePomotaskTask)(bobCtx, {
        taskId: "task_legacy_1",
        title: "CANARY_HIJACKED",
      }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(deletePomotaskTask)(bobCtx, { taskId: "task_legacy_2" }),
    ).rejects.toThrow("Not authorized");
    expect(await db.get("task_legacy_2")).not.toBeNull();
  });

  it("backfillTaskOwners paginates across batches, self-schedules with runAfter(0, ...), skips orphans safely, and patches in parallel without .collect()", async () => {
    const db = createMemoryDb();
    db.seed("projects", "proj_a", {
      ownerUserId: "user_a",
      name: "Project A",
    });
    db.seed("projects", "proj_b", {
      ownerUserId: "user_b",
      name: "Project B",
    });

    const totalTasks = MUTATION_BATCH_SIZE * 2 + 15;
    for (let i = 0; i < totalTasks; i++) {
      // Every 10th task is orphaned (missing project) to verify cursor pagination never loops
      const projectId =
        i % 10 === 0 ? "proj_missing" : i % 2 === 0 ? "proj_a" : "proj_b";
      db.seed("tasks", `task_batch_${String(i)}`, {
        projectId,
        ownerUserId: undefined,
        title: `Task ${String(i)}`,
        type: "pomotask",
        status: "pending",
        estimatedPomodoros: 1,
        realPomodoros: 0,
        waitingForClarification: false,
        retryCount: 0,
        maxRetries: 3,
        createdAt: 1000 + i,
      });
    }

    let inFlightPatches = 0;
    let maxConcurrentPatches = 0;
    let inFlightGets = 0;
    let maxConcurrentGets = 0;
    const origGet = db.get;
    const origPatch = db.patch;
    const origQuery = db.query;
    const collectSpy = vi.fn(() => {
      throw new Error("backfillTaskOwners must not call .collect()");
    });

    const instrumentedDb = {
      ...db,
      query: (tableName: string) => {
        const builder = origQuery(tableName);
        return {
          ...builder,
          collect: collectSpy,
        };
      },
      get: async (id: string) => {
        inFlightGets += 1;
        maxConcurrentGets = Math.max(maxConcurrentGets, inFlightGets);
        await new Promise((resolve) => setTimeout(resolve, 0));
        try {
          return await origGet(id);
        } finally {
          inFlightGets -= 1;
        }
      },
      patch: async (id: string, fields: Record<string, unknown>) => {
        inFlightPatches += 1;
        maxConcurrentPatches = Math.max(maxConcurrentPatches, inFlightPatches);
        await new Promise((resolve) => setTimeout(resolve, 0));
        try {
          await origPatch(id, fields);
        } finally {
          inFlightPatches -= 1;
        }
      },
    };

    const scheduledQueue: Array<{ delayMs: number; args: Record<string, any> }> =
      [];
    const runAfter = vi.fn(
      async (delayMs: number, _fnRef: unknown, args: Record<string, any>) => {
        scheduledQueue.push({ delayMs, args });
      },
    );

    const internalCtx = {
      db: instrumentedDb,
      scheduler: { runAfter },
    };

    let invocations = 0;
    let totalScanned = 0;
    let totalUpdated = 0;
    let totalSkipped = 0;

    let nextArgs: Record<string, any> | undefined = {};
    while (nextArgs !== undefined) {
      invocations += 1;
      const result = (await handlerOf(backfillTaskOwners)(
        internalCtx,
        nextArgs,
      )) as {
        scanned: number;
        updated: number;
        skipped: number;
        skippedTaskIds: string[];
      };
      expect(result.scanned).toBeLessThanOrEqual(MUTATION_BATCH_SIZE);
      totalScanned += result.scanned;
      totalUpdated += result.updated;
      totalSkipped += result.skipped;
      const next = scheduledQueue.shift();
      if (next) {
        expect(next.delayMs).toBe(0);
        nextArgs = next.args;
      } else {
        nextArgs = undefined;
      }
    }

    expect(collectSpy).not.toHaveBeenCalled();
    expect(invocations).toBe(3);
    expect(runAfter).toHaveBeenCalledTimes(2);
    expect(totalScanned).toBe(totalTasks);
    expect(totalSkipped).toBe(Math.ceil(totalTasks / 10));
    expect(totalUpdated).toBe(totalTasks - totalSkipped);
    expect(maxConcurrentGets).toBeGreaterThan(1);
    expect(maxConcurrentPatches).toBeGreaterThan(1);
  });

  describe("migrateUserTask project ownership checks", () => {
    it("allows same-owner migration and rejects cross-tenant projectId without inserting", async () => {
      const db = createMemoryDb();
      db.seed("projects", "proj_alice_1", {
        ownerUserId: "user_alice",
        name: "Alice Project",
      });
      db.seed("projects", "proj_bob_1", {
        ownerUserId: "user_bob",
        name: "Bob Project",
      });

      const bobCtx = makeCtx(db, "user_bob");

      // 1) Control call into proj_bob_1 must succeed
      const insertedId = await handlerOf(migrateUserTask)(bobCtx, {
        projectId: "proj_bob_1",
        ownerUserId: "user_bob",
        title: "Bob Legit Task",
        estimatedPomodoros: 2,
        realPomodoros: 0,
        status: "pending",
        createdAt: 1700000000000,
      });
      const insertedTask = await db.get(insertedId);
      expect(insertedTask).toMatchObject({
        projectId: "proj_bob_1",
        ownerUserId: "user_bob",
        title: "Bob Legit Task",
      });

      // 2) Cross-tenant call into proj_alice_1 must throw "Not authorized" without inserting
      await expect(
        handlerOf(migrateUserTask)(bobCtx, {
          projectId: "proj_alice_1",
          ownerUserId: "user_bob",
          title: "CANARY_INJECTED_TASK",
          estimatedPomodoros: 1,
          realPomodoros: 0,
          status: "pending",
          createdAt: 1700000000000,
        }),
      ).rejects.toThrow("Not authorized");

      const allTasks = await db.query("tasks").collect();
      expect(allTasks.map((t: any) => t.title)).toEqual(["Bob Legit Task"]);
    });

    it("throws Not authorized for missing projectId before querying tasks", async () => {
      const querySpy = vi.fn();
      const insertSpy = vi.fn();
      const ctx = {
        auth: {
          getUserIdentity: vi.fn(async () => ({
            subject: "user_bob|session-bob",
          })),
        },
        db: {
          get: vi.fn(async () => null),
          query: querySpy,
          insert: insertSpy,
        },
      };

      await expect(
        handlerOf(migrateUserTask)(ctx, {
          projectId: "proj_missing",
          ownerUserId: "user_bob",
          externalId: "ext-1",
          title: "Orphan Task",
          estimatedPomodoros: 1,
          realPomodoros: 0,
          status: "pending",
          createdAt: 1700000000000,
        }),
      ).rejects.toThrow("Not authorized");

      expect(querySpy).not.toHaveBeenCalled();
      expect(insertSpy).not.toHaveBeenCalled();
    });

    it("throws Not authorized for cross-tenant or ownerless project before querying tasks", async () => {
      const querySpy = vi.fn();
      const insertSpy = vi.fn();

      const crossTenantCtx = {
        auth: {
          getUserIdentity: vi.fn(async () => ({
            subject: "user_bob|session-bob",
          })),
        },
        db: {
          get: vi.fn(async () => ({
            _id: "proj_alice_1",
            ownerUserId: "user_alice",
          })),
          query: querySpy,
          insert: insertSpy,
        },
      };

      await expect(
        handlerOf(migrateUserTask)(crossTenantCtx, {
          projectId: "proj_alice_1",
          ownerUserId: "user_bob",
          externalId: "ext-1",
          title: "CANARY_INJECTED_TASK",
          estimatedPomodoros: 1,
          realPomodoros: 0,
          status: "pending",
          createdAt: 1700000000000,
        }),
      ).rejects.toThrow("Not authorized");

      const ownerlessProjectCtx = {
        auth: {
          getUserIdentity: vi.fn(async () => ({
            subject: "user_bob|session-bob",
          })),
        },
        db: {
          get: vi.fn(async () => ({
            _id: "proj_ownerless",
            ownerUserId: undefined,
          })),
          query: querySpy,
          insert: insertSpy,
        },
      };

      await expect(
        handlerOf(migrateUserTask)(ownerlessProjectCtx, {
          projectId: "proj_ownerless",
          ownerUserId: "user_bob",
          externalId: "ext-2",
          title: "CANARY_OWNERLESS_PROJECT",
          estimatedPomodoros: 1,
          realPomodoros: 0,
          status: "pending",
          createdAt: 1700000000000,
        }),
      ).rejects.toThrow("Not authorized");

      expect(querySpy).not.toHaveBeenCalled();
      expect(insertSpy).not.toHaveBeenCalled();
    });
  });
});

describe("estimatedPomodoros bounds and split guards", () => {
  type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
  const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

  const invalidValues = [
    0,
    -1,
    -100,
    MAX_ESTIMATED_POMODOROS + 1,
    500,
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    1.5,
    2.7,
    9.99,
  ];

  const validValues = [1, 2, 5, MAX_ESTIMATED_POMODOROS];

  it("assertValidEstimatedPomodoros accepts integers 1..10 and rejects invalid values", () => {
    for (const val of validValues) {
      expect(() => {
        assertValidEstimatedPomodoros(val);
      }).not.toThrow();
    }
    for (const val of invalidValues) {
      expect(() => {
        assertValidEstimatedPomodoros(val);
      }).toThrow(/estimatedPomodoros must be an integer between 1 and 10/);
    }
  });

  it("createPomotaskTask rejects out-of-range, non-finite, and fractional estimatedPomodoros without inserting", async () => {
    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async () => ({
          _id: "proj-1",
          ownerUserId: "user-1",
          name: "Project",
        })),
        insert: vi.fn(async () => "task-1"),
      },
    };

    for (const bad of invalidValues) {
      await expect(
        handlerOf(createPomotaskTask)(ctx, {
          projectId: "proj-1",
          title: "CANARY_UNBOUNDED_CREATE",
          estimatedPomodoros: bad,
        }),
      ).rejects.toThrow(/estimatedPomodoros must be an integer between 1 and 10/);
    }
    expect(ctx.db.insert).not.toHaveBeenCalled();

    for (const good of validValues) {
      const id = await handlerOf(createPomotaskTask)(ctx, {
        projectId: "proj-1",
        title: `Valid ${String(good)}`,
        estimatedPomodoros: good,
      });
      expect(id).toBe("task-1");
    }
    expect(ctx.db.insert).toHaveBeenCalledTimes(validValues.length);
  });

  it("updatePomotaskTask rejects invalid estimatedPomodoros without patching and allows 1..10", async () => {
    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async () => ({
          _id: "t1",
          type: "pomotask",
          ownerUserId: "user-1",
          status: "pending",
          estimatedPomodoros: 2,
        })),
        patch: vi.fn(async () => undefined),
      },
    };

    for (const bad of invalidValues) {
      await expect(
        handlerOf(updatePomotaskTask)(ctx, {
          taskId: "t1",
          estimatedPomodoros: bad,
        }),
      ).rejects.toThrow(/estimatedPomodoros must be an integer between 1 and 10/);
    }
    expect(ctx.db.patch).not.toHaveBeenCalled();

    for (const good of validValues) {
      await handlerOf(updatePomotaskTask)(ctx, {
        taskId: "t1",
        estimatedPomodoros: good,
      });
    }
    expect(ctx.db.patch).toHaveBeenCalledTimes(validValues.length);
  });

  it("migrateUserTask rejects invalid estimatedPomodoros without inserting and allows 1..10", async () => {
    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async () => ({
          _id: "proj-1",
          ownerUserId: "user-1",
        })),
        query: vi.fn(() => ({
          filter: vi.fn(() => ({
            first: vi.fn(async () => null),
          })),
        })),
        insert: vi.fn(async () => "migrated-1"),
      },
    };

    for (const bad of invalidValues) {
      await expect(
        handlerOf(migrateUserTask)(ctx, {
          projectId: "proj-1",
          ownerUserId: "user-1",
          title: "Migrated Task",
          estimatedPomodoros: bad,
          realPomodoros: 0,
          status: "pending",
          createdAt: 1000,
        }),
      ).rejects.toThrow(/estimatedPomodoros must be an integer between 1 and 10/);
    }
    expect(ctx.db.insert).not.toHaveBeenCalled();

    for (const good of validValues) {
      const id = await handlerOf(migrateUserTask)(ctx, {
        projectId: "proj-1",
        ownerUserId: "user-1",
        title: `Migrated ${String(good)}`,
        estimatedPomodoros: good,
        realPomodoros: 0,
        status: "pending",
        createdAt: 1000,
      });
      expect(id).toBe("migrated-1");
    }
    expect(ctx.db.insert).toHaveBeenCalledTimes(validValues.length);
  });

  it("splitPomotaskTask rejects legacy tasks with invalid estimatedPomodoros (including > 10, fractional, non-finite) and <= 1", async () => {
    for (const bad of invalidValues) {
      const ctx = {
        auth: {
          getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
        },
        db: {
          get: vi.fn(async () => ({
            _id: "t1",
            projectId: "proj-1",
            ownerUserId: "user-1",
            title: "Legacy Oversized",
            type: "pomotask",
            status: "pending",
            estimatedPomodoros: bad,
          })),
          patch: vi.fn(async () => undefined),
          insert: vi.fn(async () => "sub-1"),
        },
      };

      await expect(
        handlerOf(splitPomotaskTask)(ctx, { taskId: "t1" }),
      ).rejects.toThrow(/estimatedPomodoros must be an integer between 1 and 10/);
      expect(ctx.db.patch).not.toHaveBeenCalled();
      expect(ctx.db.insert).not.toHaveBeenCalled();
    }

    // Still rejects estimatedPomodoros === 1
    const singleCtx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async () => ({
          _id: "t1",
          projectId: "proj-1",
          ownerUserId: "user-1",
          title: "Single",
          type: "pomotask",
          status: "pending",
          estimatedPomodoros: 1,
        })),
        patch: vi.fn(async () => undefined),
        insert: vi.fn(async () => "sub-1"),
      },
    };
    await expect(
      handlerOf(splitPomotaskTask)(singleCtx, { taskId: "t1" }),
    ).rejects.toThrow("Only tasks with estimatedPomodoros > 1 can be split");
    expect(singleCtx.db.patch).not.toHaveBeenCalled();
    expect(singleCtx.db.insert).not.toHaveBeenCalled();
  });

  it("splitPomotaskTask allows splitting 2..10 once and rejects splitting an already-divided task", async () => {
    let currentTask = {
      _id: "t1",
      projectId: "proj-1",
      ownerUserId: "user-1",
      title: "Splittable",
      type: "pomotask",
      status: "pending",
      estimatedPomodoros: MAX_ESTIMATED_POMODOROS,
    };

    let subSeq = 0;
    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1|session-1" })),
      },
      db: {
        get: vi.fn(async () => ({ ...currentTask })),
        patch: vi.fn(async (_id: string, patch: Record<string, unknown>) => {
          currentTask = { ...currentTask, ...patch };
        }),
        insert: vi.fn(async () => `sub-${String(++subSeq)}`),
      },
    };

    const subtaskIds = await handlerOf(splitPomotaskTask)(ctx, {
      taskId: "t1",
    });
    expect(subtaskIds).toHaveLength(2);
    expect(currentTask.status).toBe("divided");
    expect(ctx.db.insert).toHaveBeenCalledTimes(2);

    // Calling splitPomotaskTask a second time must fail without inserting more subtasks
    await expect(
      handlerOf(splitPomotaskTask)(ctx, { taskId: "t1" }),
    ).rejects.toThrow("Task has already been divided");
    expect(ctx.db.insert).toHaveBeenCalledTimes(2);
    expect(ctx.db.patch).toHaveBeenCalledTimes(1);
  });
});

describe("auth-first ordering, uniform authorization errors, and getPomotaskTask ID normalization", () => {
  type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
  const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

  function createSpyDb(docs: Record<string, { table: string; doc: Record<string, unknown> }>) {
    const entries = new Map(Object.entries(docs));
    return {
      get: vi.fn(async (id: string) => entries.get(id)?.doc ?? null),
      patch: vi.fn(async () => undefined),
      insert: vi.fn(async () => "sub-1"),
      delete: vi.fn(async () => undefined),
      normalizeId: vi.fn((tableName: string, id: string) =>
        entries.get(id)?.table === tableName ? id : null,
      ),
    };
  }

  function makeAuthCtx(
    db: ReturnType<typeof createSpyDb>,
    userId: string | null,
  ) {
    return {
      auth: {
        getUserIdentity: vi.fn(async () =>
          userId ? { subject: `${userId}|session-1` } : null,
        ),
      },
      db,
    };
  }

  it("rejects unauthenticated calls to updatePomotaskTask, deletePomotaskTask, and splitPomotaskTask with Not authenticated without calling db.get", async () => {
    const db = createSpyDb({
      "tasks:victim-task-1": {
        table: "tasks",
        doc: {
          _id: "tasks:victim-task-1",
          projectId: "proj-1",
          ownerUserId: "user-victim",
          title: "Victim Task",
          type: "pomotask",
          status: "pending",
          estimatedPomodoros: 3,
        },
      },
    });
    const unauthCtx = makeAuthCtx(db, null);

    for (const taskId of ["tasks:missing-task-id", "tasks:victim-task-1"]) {
      await expect(
        handlerOf(updatePomotaskTask)(unauthCtx, { taskId, title: "probe" }),
      ).rejects.toThrow("Not authenticated");
      await expect(
        handlerOf(deletePomotaskTask)(unauthCtx, { taskId }),
      ).rejects.toThrow("Not authenticated");
      await expect(
        handlerOf(splitPomotaskTask)(unauthCtx, { taskId }),
      ).rejects.toThrow("Not authenticated");
    }

    expect(db.get).not.toHaveBeenCalled();
    expect(db.patch).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("returns uniform Not authorized error to authenticated non-owners for both missing and foreign task IDs", async () => {
    const db = createSpyDb({
      "tasks:victim-task-1": {
        table: "tasks",
        doc: {
          _id: "tasks:victim-task-1",
          projectId: "proj-1",
          ownerUserId: "user-victim",
          title: "Victim Task",
          type: "pomotask",
          status: "pending",
          estimatedPomodoros: 3,
        },
      },
    });
    const attackerCtx = makeAuthCtx(db, "user-attacker");

    for (const taskId of ["tasks:missing-task-id", "tasks:victim-task-1"]) {
      await expect(
        handlerOf(updatePomotaskTask)(attackerCtx, { taskId, title: "probe" }),
      ).rejects.toThrow("Not authorized");
      await expect(
        handlerOf(deletePomotaskTask)(attackerCtx, { taskId }),
      ).rejects.toThrow("Not authorized");
      await expect(
        handlerOf(splitPomotaskTask)(attackerCtx, { taskId }),
      ).rejects.toThrow("Not authorized");
    }

    expect(db.patch).not.toHaveBeenCalled();
    expect(db.delete).not.toHaveBeenCalled();
    expect(db.insert).not.toHaveBeenCalled();
  });

  it("getPomotaskTask returns null without calling db.get when unauthenticated", async () => {
    const db = createSpyDb({
      "tasks:victim-task-1": {
        table: "tasks",
        doc: {
          _id: "tasks:victim-task-1",
          ownerUserId: "user-victim",
          type: "pomotask",
          title: "Victim Task",
        },
      },
    });
    const unauthCtx = makeAuthCtx(db, null);

    expect(
      await handlerOf(getPomotaskTask)(unauthCtx, {
        taskId: "tasks:victim-task-1",
      }),
    ).toBeNull();
    expect(db.normalizeId).not.toHaveBeenCalled();
    expect(db.get).not.toHaveBeenCalled();
  });

  it("getPomotaskTask returns null without calling db.get for empty, skip, malformed, or cross-table IDs", async () => {
    const db = createSpyDb({
      "agents:attacker-agent-1": {
        table: "agents",
        doc: {
          _id: "agents:attacker-agent-1",
          ownerUserId: "user-attacker",
          type: "pomotask",
          name: "Disguised Agent",
        },
      },
      "tasks:attacker-task-1": {
        table: "tasks",
        doc: {
          _id: "tasks:attacker-task-1",
          ownerUserId: "user-attacker",
          type: "pomotask",
          title: "Owned Task",
        },
      },
    });
    const attackerCtx = makeAuthCtx(db, "user-attacker");

    for (const badId of [
      "",
      "skip",
      "not-an-id",
      "agents:attacker-agent-1",
    ]) {
      expect(
        await handlerOf(getPomotaskTask)(attackerCtx, { taskId: badId }),
      ).toBeNull();
    }
    expect(db.normalizeId).toHaveBeenCalledTimes(2);
    expect(db.normalizeId).toHaveBeenNthCalledWith(1, "tasks", "not-an-id");
    expect(db.normalizeId).toHaveNthReturnedWith(1, null);
    expect(db.normalizeId).toHaveBeenNthCalledWith(
      2,
      "tasks",
      "agents:attacker-agent-1",
    );
    expect(db.normalizeId).toHaveNthReturnedWith(2, null);
    expect(db.get).not.toHaveBeenCalled();

    // Valid owned tasks ID succeeds
    const ownedTask = await handlerOf(getPomotaskTask)(attackerCtx, {
      taskId: "tasks:attacker-task-1",
    });
    expect(ownedTask).toMatchObject({
      _id: "tasks:attacker-task-1",
      title: "Owned Task",
    });
    expect(db.normalizeId).toHaveBeenCalledWith(
      "tasks",
      "tasks:attacker-task-1",
    );
    expect(db.get).toHaveBeenCalledTimes(1);
    expect(db.get).toHaveBeenCalledWith("tasks:attacker-task-1");
  });
});

describe("Convex tasks tenant-scoped indexes and cross-tenant scan prevention", () => {
  type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
  const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

  interface IndexedDoc {
    _id: string;
    _creationTime: number;
    ownerUserId?: string;
    [key: string]: unknown;
  }

  function createIndexedTasksCtx(
    seed: {
      projects: IndexedDoc[];
      tasks: IndexedDoc[];
      agents?: IndexedDoc[];
    },
    userId: string | null,
  ) {
    let seq = 1;
    const tables = new Map<string, Map<string, IndexedDoc>>([
      ["projects", new Map(seed.projects.map((p) => [p._id, { ...p }]))],
      ["tasks", new Map(seed.tasks.map((t) => [t._id, { ...t }]))],
      ["agents", new Map((seed.agents ?? []).map((a) => [a._id, { ...a }]))],
    ]);
    const idToTable = new Map<string, string>();
    for (const [tableName, map] of tables.entries()) {
      for (const id of map.keys()) {
        idToTable.set(id, tableName);
      }
    }

    const queryAudits: Array<{
      table: string;
      usedIndex: string | null;
      indexChecks: Array<{ field: string; value: unknown }>;
      crossTenantDocsScanned: number;
    }> = [];

    const db = {
      get: vi.fn(async (id: string) => {
        const tableName = idToTable.get(id);
        if (!tableName) return null;
        const doc = tables.get(tableName)?.get(id);
        return doc ? { ...doc } : null;
      }),
      insert: vi.fn(async (tableName: string, doc: Record<string, unknown>) => {
        const id = `${tableName}_new_${String(seq++)}`;
        const record: IndexedDoc = {
          ...doc,
          _id: id,
          _creationTime: 10_000 + seq,
        };
        const table = tables.get(tableName);
        if (table) table.set(id, record);
        idToTable.set(id, tableName);
        return id;
      }),
      patch: vi.fn(async (id: string, patch: Record<string, unknown>) => {
        const tableName = idToTable.get(id);
        if (!tableName) return;
        const table = tables.get(tableName);
        const existing = table?.get(id);
        if (table && existing) {
          table.set(id, { ...existing, ...patch });
        }
      }),
      query: vi.fn((tableName: string) => {
        const audit = {
          table: tableName,
          usedIndex: null as string | null,
          indexChecks: [] as Array<{ field: string; value: unknown }>,
          crossTenantDocsScanned: 0,
        };
        queryAudits.push(audit);

        const filterPredicates: Array<(doc: IndexedDoc) => boolean> = [];

        const run = () => {
          const table = tables.get(tableName);
          const allDocs = table ? Array.from(table.values()) : [];
          const candidates =
            audit.usedIndex !== null
              ? allDocs.filter((doc) =>
                  audit.indexChecks.every(
                    ({ field, value }) => doc[field] === value,
                  ),
                )
              : allDocs;

          for (const doc of candidates) {
            if (userId !== null && doc.ownerUserId !== userId) {
              audit.crossTenantDocsScanned += 1;
            }
          }

          return candidates
            .filter((doc) => filterPredicates.every((p) => p(doc)))
            .map((doc) => ({ ...doc }));
        };

        const builder: any = {
          withIndex: vi.fn((indexName: string, indexFn: (q: any) => any) => {
            audit.usedIndex = indexName;
            const indexQ: any = {
              eq: (field: string, value: unknown) => {
                audit.indexChecks.push({ field, value });
                return indexQ;
              },
            };
            indexFn(indexQ);
            return builder;
          }),
          filter: vi.fn((predicateFn: (q: any) => any) => {
            const evalExpr = (doc: IndexedDoc, expr: any): any => {
              if (expr && typeof expr === "object" && "__op" in expr) {
                if (expr.__op === "field") return doc[expr.name];
                if (expr.__op === "eq") {
                  return evalExpr(doc, expr.a) === evalExpr(doc, expr.b);
                }
                if (expr.__op === "and") {
                  return expr.args.every((sub: any) =>
                    Boolean(evalExpr(doc, sub)),
                  );
                }
              }
              return expr;
            };
            const expr = predicateFn({
              field: (name: string) => ({ __op: "field", name }),
              eq: (a: any, b: any) => ({ __op: "eq", a, b }),
              and: (...args: any[]) => ({ __op: "and", args }),
            });
            filterPredicates.push((doc) => Boolean(evalExpr(doc, expr)));
            return builder;
          }),
          take: vi.fn(async (n: number) => run().slice(0, n)),
          first: vi.fn(async () => run()[0] ?? null),
        };

        return builder;
      }),
    };

    return {
      ctx: {
        auth: {
          getUserIdentity: vi.fn(async () =>
            userId ? { subject: `${userId}|session-1` } : null,
          ),
        },
        db,
      },
      queryAudits,
    };
  }

  function seedMultiTenantData() {
    const projects: IndexedDoc[] = [];
    const tasks: IndexedDoc[] = [];
    for (let i = 1; i <= 5; i++) {
      projects.push({
        _id: `proj_other_${String(i)}`,
        _creationTime: 1000 + i,
        ownerUserId: "user_other_tenant",
        name: `Other Project ${String(i)}`,
      });
      tasks.push({
        _id: `task_other_${String(i)}`,
        _creationTime: 1000 + i,
        projectId: `proj_other_${String(i)}`,
        ownerUserId: "user_other_tenant",
        externalId: `ext-other-task-${String(i)}`,
        title: `Other Task ${String(i)}`,
        type: "coding",
        status: "pending",
        waitingForClarification: false,
        retryCount: 0,
        maxRetries: 3,
        createdAt: 1000 + i,
      });
    }
    projects.push({
      _id: "proj_victim_1",
      _creationTime: 2000,
      ownerUserId: "user_victim",
      name: "Victim Project",
    });
    tasks.push({
      _id: "task_victim_1",
      _creationTime: 2001,
      projectId: "proj_victim_1",
      ownerUserId: "user_victim",
      externalId: "ext-victim-existing",
      title: "Victim Coding Task",
      type: "coding",
      status: "pending",
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 2001,
    });
    const agents: IndexedDoc[] = [
      {
        _id: "agent_victim_1",
        _creationTime: 2000,
        ownerUserId: "user_victim",
        name: "Victim Agent",
        type: "coding",
        status: "active",
      },
    ];
    return { projects, tasks, agents };
  }

  it("listByProject uses by_owner_project index and scans 0 cross-tenant tasks", async () => {
    const { ctx, queryAudits } = createIndexedTasksCtx(
      seedMultiTenantData(),
      "user_victim",
    );

    const results = (await handlerOf(listByProject)(ctx, {
      projectId: "proj_victim_1",
    })) as IndexedDoc[];

    expect(results.map((t) => t._id)).toEqual(["task_victim_1"]);
    expect(queryAudits).toHaveLength(1);
    expect(queryAudits[0]).toEqual({
      table: "tasks",
      usedIndex: "by_owner_project",
      indexChecks: [
        { field: "ownerUserId", value: "user_victim" },
        { field: "projectId", value: "proj_victim_1" },
      ],
      crossTenantDocsScanned: 0,
    });
  });

  it("migrateUserTask uses by_owner_externalId index, dedupes retries, and scans 0 cross-tenant tasks", async () => {
    const { ctx, queryAudits } = createIndexedTasksCtx(
      seedMultiTenantData(),
      "user_victim",
    );

    const dedupedId = await handlerOf(migrateUserTask)(ctx, {
      projectId: "proj_victim_1",
      ownerUserId: "user_victim",
      title: "Duplicate Attempt",
      estimatedPomodoros: 1,
      realPomodoros: 0,
      status: "pending",
      createdAt: 3000,
      externalId: "ext-victim-existing",
    });
    expect(dedupedId).toBe("task_victim_1");
    expect(ctx.db.insert).not.toHaveBeenCalled();

    const newId = await handlerOf(migrateUserTask)(ctx, {
      projectId: "proj_victim_1",
      ownerUserId: "user_victim",
      title: "Victim Migrated Task",
      estimatedPomodoros: 1,
      realPomodoros: 0,
      status: "pending",
      createdAt: 3001,
      externalId: "ext-task-1",
    });
    expect(newId).toMatch(/^tasks_new_/);
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);

    expect(queryAudits).toHaveLength(2);
    expect(queryAudits[0]).toEqual({
      table: "tasks",
      usedIndex: "by_owner_externalId",
      indexChecks: [
        { field: "ownerUserId", value: "user_victim" },
        { field: "externalId", value: "ext-victim-existing" },
      ],
      crossTenantDocsScanned: 0,
    });
    expect(queryAudits[1]).toEqual({
      table: "tasks",
      usedIndex: "by_owner_externalId",
      indexChecks: [
        { field: "ownerUserId", value: "user_victim" },
        { field: "externalId", value: "ext-task-1" },
      ],
      crossTenantDocsScanned: 0,
    });
  });

  it("claimTask uses by_owner_status_type index and scans 0 cross-tenant tasks", async () => {
    const { ctx, queryAudits } = createIndexedTasksCtx(
      seedMultiTenantData(),
      "user_victim",
    );

    const claimed = (await handlerOf(claimTask)(ctx, {
      agentId: "agent_victim_1",
      type: "coding",
    })) as IndexedDoc | null;

    expect(claimed?._id).toBe("task_victim_1");
    expect(claimed?.status).toBe("in_progress");
    expect(queryAudits).toHaveLength(1);
    expect(queryAudits[0]).toEqual({
      table: "tasks",
      usedIndex: "by_owner_status_type",
      indexChecks: [
        { field: "ownerUserId", value: "user_victim" },
        { field: "status", value: "pending" },
        { field: "type", value: "coding" },
      ],
      crossTenantDocsScanned: 0,
    });
  });
});

describe("Convex tasks string length validation", () => {
  type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
  const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

  function createValidationCtx() {
    const docs = new Map<string, Record<string, unknown>>([
      ["proj_1", { _id: "proj_1", ownerUserId: "user_1", baseBranch: "main" }],
      ["agent_1", { _id: "agent_1", ownerUserId: "user_1", name: "Agent 1" }],
      [
        "task_1",
        {
          _id: "task_1",
          projectId: "proj_1",
          ownerUserId: "user_1",
          type: "pomotask",
          title: "Existing Task",
          status: "pending",
        },
      ],
      [
        "agent_task_1",
        {
          _id: "agent_task_1",
          projectId: "proj_1",
          ownerUserId: "user_1",
          type: "coding",
          title: "Agent Task",
          status: "in_progress",
          claimedBy: "agent_1",
          retryCount: 0,
          maxRetries: 3,
        },
      ],
    ]);
    return {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user_1|session-1" })),
      },
      db: {
        get: vi.fn(async (id: string) => {
          const doc = docs.get(id);
          return doc ? { ...doc } : null;
        }),
        insert: vi.fn(async () => "tasks_inserted_len"),
        patch: vi.fn(async () => undefined),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            first: vi.fn(async () => null),
          })),
        })),
      },
    };
  }

  it("enforces max length for title, description, and type in createTask", async () => {
    const ctx = createValidationCtx();

    await expect(
      handlerOf(createTask)(ctx, {
        projectId: "proj_1",
        title: "t".repeat(MAX_TASK_TITLE_LENGTH + 1),
        type: "coding",
      }),
    ).rejects.toThrow(/Task title must be/);

    await expect(
      handlerOf(createTask)(ctx, {
        projectId: "proj_1",
        title: "Valid title",
        description: "d".repeat(MAX_TASK_DESCRIPTION_LENGTH + 1),
        type: "coding",
      }),
    ).rejects.toThrow(/Task description must be/);

    await expect(
      handlerOf(createTask)(ctx, {
        projectId: "proj_1",
        title: "Valid title",
        type: "y".repeat(MAX_TASK_TYPE_LENGTH + 1),
      }),
    ).rejects.toThrow(/Task type must be/);

    expect(ctx.db.insert).not.toHaveBeenCalled();

    const id = await handlerOf(createTask)(ctx, {
      projectId: "proj_1",
      title: "t".repeat(MAX_TASK_TITLE_LENGTH),
      description: "d".repeat(MAX_TASK_DESCRIPTION_LENGTH),
      type: "y".repeat(MAX_TASK_TYPE_LENGTH),
    });
    expect(id).toBe("tasks_inserted_len");
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });

  it("enforces max length for message in reportProgress", async () => {
    const ctx = createValidationCtx();

    await expect(
      handlerOf(reportProgress)(ctx, {
        taskId: "agent_task_1",
        agentId: "agent_1",
        message: "m".repeat(MAX_TASK_LOG_MESSAGE_LENGTH + 1),
        level: "info",
      }),
    ).rejects.toThrow(/Progress message must be/);

    expect(ctx.db.insert).not.toHaveBeenCalled();
    expect(ctx.db.patch).not.toHaveBeenCalled();

    await handlerOf(reportProgress)(ctx, {
      taskId: "agent_task_1",
      agentId: "agent_1",
      message: "m".repeat(MAX_TASK_LOG_MESSAGE_LENGTH),
      level: "info",
    });
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
    expect(ctx.db.patch).toHaveBeenCalledTimes(1);
  });

  it("enforces max length for prUrl, commitSha, resultType, and resultPayload in completeTask", async () => {
    const ctx = createValidationCtx();

    await expect(
      handlerOf(completeTask)(ctx, {
        taskId: "agent_task_1",
        agentId: "agent_1",
        prUrl: "u".repeat(MAX_TASK_PR_URL_LENGTH + 1),
      }),
    ).rejects.toThrow(/PR URL must be/);

    await expect(
      handlerOf(completeTask)(ctx, {
        taskId: "agent_task_1",
        agentId: "agent_1",
        commitSha: "s".repeat(MAX_TASK_COMMIT_SHA_LENGTH + 1),
      }),
    ).rejects.toThrow(/Commit SHA must be/);

    await expect(
      handlerOf(completeTask)(ctx, {
        taskId: "agent_task_1",
        agentId: "agent_1",
        resultType: "r".repeat(MAX_TASK_RESULT_TYPE_LENGTH + 1),
      }),
    ).rejects.toThrow(/Result type must be/);

    await expect(
      handlerOf(completeTask)(ctx, {
        taskId: "agent_task_1",
        agentId: "agent_1",
        resultPayload: "p".repeat(MAX_TASK_RESULT_PAYLOAD_LENGTH + 1),
      }),
    ).rejects.toThrow(/Result payload must be/);

    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();

    await handlerOf(completeTask)(ctx, {
      taskId: "agent_task_1",
      agentId: "agent_1",
      prUrl: "u".repeat(MAX_TASK_PR_URL_LENGTH),
      commitSha: "s".repeat(MAX_TASK_COMMIT_SHA_LENGTH),
      resultType: "r".repeat(MAX_TASK_RESULT_TYPE_LENGTH),
      resultPayload: "p".repeat(MAX_TASK_RESULT_PAYLOAD_LENGTH),
    });
    expect(ctx.db.patch).toHaveBeenCalledTimes(1);
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });

  it("enforces max length for reason in failTask", async () => {
    const ctx = createValidationCtx();

    await expect(
      handlerOf(failTask)(ctx, {
        taskId: "agent_task_1",
        agentId: "agent_1",
        reason: "r".repeat(MAX_TASK_FAIL_REASON_LENGTH + 1),
      }),
    ).rejects.toThrow(/Failure reason must be/);

    expect(ctx.db.insert).not.toHaveBeenCalled();
    expect(ctx.db.patch).not.toHaveBeenCalled();

    await handlerOf(failTask)(ctx, {
      taskId: "agent_task_1",
      agentId: "agent_1",
      reason: "r".repeat(MAX_TASK_FAIL_REASON_LENGTH),
    });
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
    expect(ctx.db.patch).toHaveBeenCalledTimes(1);
  });

  it("enforces max length for title in createPomotaskTask", async () => {
    const ctx = createValidationCtx();

    await expect(
      handlerOf(createPomotaskTask)(ctx, {
        projectId: "proj_1",
        title: "t".repeat(MAX_TASK_TITLE_LENGTH + 1),
        estimatedPomodoros: 2,
      }),
    ).rejects.toThrow(/Task title must be/);

    expect(ctx.db.insert).not.toHaveBeenCalled();

    const id = await handlerOf(createPomotaskTask)(ctx, {
      projectId: "proj_1",
      title: "t".repeat(MAX_TASK_TITLE_LENGTH),
      estimatedPomodoros: 2,
    });
    expect(id).toBe("tasks_inserted_len");
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });

  it("enforces max length for title and valid status allowlist in updatePomotaskTask", async () => {
    const ctx = createValidationCtx();

    await expect(
      handlerOf(updatePomotaskTask)(ctx, {
        taskId: "task_1",
        title: "t".repeat(MAX_TASK_TITLE_LENGTH + 1),
      }),
    ).rejects.toThrow(/Task title must be/);

    await expect(
      handlerOf(updatePomotaskTask)(ctx, {
        taskId: "task_1",
        status: "invalid_status",
      }),
    ).rejects.toThrow(/Task status must be one of:/);

    expect(ctx.db.patch).not.toHaveBeenCalled();

    for (const status of POMOTASK_STATUSES) {
      await handlerOf(updatePomotaskTask)(ctx, {
        taskId: "task_1",
        title: "t".repeat(MAX_TASK_TITLE_LENGTH),
        status,
      });
    }
    expect(ctx.db.patch).toHaveBeenCalledTimes(POMOTASK_STATUSES.length);
  });

  it("enforces max length for title and externalId and valid status in migrateUserTask", async () => {
    const ctx = createValidationCtx();

    await expect(
      handlerOf(migrateUserTask)(ctx, {
        projectId: "proj_1",
        ownerUserId: "user_1",
        title: "t".repeat(MAX_TASK_TITLE_LENGTH + 1),
        estimatedPomodoros: 1,
        realPomodoros: 0,
        status: "pending",
        createdAt: 1000,
        externalId: "ext-long",
      }),
    ).rejects.toThrow(/Task title must be/);

    await expect(
      handlerOf(migrateUserTask)(ctx, {
        projectId: "proj_1",
        ownerUserId: "user_1",
        title: "Valid title",
        estimatedPomodoros: 1,
        realPomodoros: 0,
        status: "unknown_status",
        createdAt: 1000,
        externalId: "ext-bad-status",
      }),
    ).rejects.toThrow(/Task status must be one of:/);

    await expect(
      handlerOf(migrateUserTask)(ctx, {
        projectId: "proj_1",
        ownerUserId: "user_1",
        title: "Valid title",
        estimatedPomodoros: 1,
        realPomodoros: 0,
        status: "pending",
        createdAt: 1000,
        externalId: "e".repeat(MAX_EXTERNAL_ID_LENGTH + 1),
      }),
    ).rejects.toThrow(/External ID must be/);

    expect(ctx.db.query).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();

    const id = await handlerOf(migrateUserTask)(ctx, {
      projectId: "proj_1",
      ownerUserId: "user_1",
      title: "t".repeat(MAX_TASK_TITLE_LENGTH),
      estimatedPomodoros: 1,
      realPomodoros: 0,
      status: "divided",
      createdAt: 1000,
      externalId: "e".repeat(MAX_EXTERNAL_ID_LENGTH),
    });
    expect(id).toBe("tasks_inserted_len");
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });
});

