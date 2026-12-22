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

import {
  assertMaxArrayLength,
  assertMaxLength,
  assertValidPomotaskStatus,
  MAX_AGENT_CAPABILITIES_COUNT,
  MAX_AGENT_CAPABILITY_LENGTH,
  MAX_AGENT_NAME_LENGTH,
  MAX_AGENT_TYPE_LENGTH,
  MAX_COMMENT_MESSAGE_LENGTH,
  MAX_COMMENT_TYPE_LENGTH,
  POMOTASK_STATUSES,
} from "../../../convex/lib/validation";
import { registerAgent } from "../../../convex/agents";
import { addComment } from "../../../convex/comments";
import { migrateUserProject } from "../../../convex/projects";
import {
  completeTask,
  createTask,
  failTask,
  migrateUserTask,
  reportProgress,
  updatePomotaskTask,
} from "../../../convex/tasks";

type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

describe("convex/lib/validation helpers", () => {
  it("assertMaxLength allows undefined and strings up to maxLength, and rejects longer strings", () => {
    expect(() => {
      assertMaxLength(undefined, 5, "Field");
    }).not.toThrow();
    expect(() => {
      assertMaxLength("12345", 5, "Field");
    }).not.toThrow();
    expect(() => {
      assertMaxLength("123456", 5, "Field");
    }).toThrow("Field must be 5 characters or fewer");
  });

  it("assertMaxArrayLength enforces both max item count and max per-item length", () => {
    expect(() => {
      assertMaxArrayLength(undefined, 2, 4, "Caps");
    }).not.toThrow();
    expect(() => {
      assertMaxArrayLength([], 2, 4, "Caps");
    }).not.toThrow();
    expect(() => {
      assertMaxArrayLength(["abcd", "efgh"], 2, 4, "Caps");
    }).not.toThrow();
    expect(() => {
      assertMaxArrayLength(["a", "b", "c"], 2, 4, "Caps");
    }).toThrow("Caps must contain 2 items or fewer");
    expect(() => {
      assertMaxArrayLength(["ok", "12345"], 2, 4, "Caps");
    }).toThrow("Caps item must be 4 characters or fewer");
  });

  it("assertValidPomotaskStatus accepts all allowed statuses and rejects invalid values", () => {
    expect(() => {
      assertValidPomotaskStatus(undefined);
    }).not.toThrow();
    for (const status of POMOTASK_STATUSES) {
      expect(() => {
        assertValidPomotaskStatus(status);
      }).not.toThrow();
    }
    expect(() => {
      assertValidPomotaskStatus("invalid_status");
    }).toThrow(/Task status must be one of:/);
  });
});

describe("convex/agents.ts registerAgent length and array validation", () => {
  function createAgentCtx() {
    const docs = new Map<string, Record<string, unknown>>();
    return {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user_1|session-1" })),
      },
      db: {
        insert: vi.fn(async (_table: string, doc: Record<string, unknown>) => {
          docs.set("agent_1", { _id: "agent_1", ...doc });
          return "agent_1";
        }),
        get: vi.fn(async (id: string) => {
          const doc = docs.get(id);
          return doc ? { ...doc } : null;
        }),
      },
    };
  }

  it("rejects oversized name, type, capabilities count, and capability item length without inserting", async () => {
    const ctx = createAgentCtx();

    await expect(
      handlerOf(registerAgent)(ctx, {
        name: "a".repeat(MAX_AGENT_NAME_LENGTH + 1),
        type: "coder",
        capabilities: ["ts"],
      }),
    ).rejects.toThrow(/Agent name must be/);

    await expect(
      handlerOf(registerAgent)(ctx, {
        name: "Agent",
        type: "t".repeat(MAX_AGENT_TYPE_LENGTH + 1),
        capabilities: ["ts"],
      }),
    ).rejects.toThrow(/Agent type must be/);

    await expect(
      handlerOf(registerAgent)(ctx, {
        name: "Agent",
        type: "coder",
        capabilities: Array.from(
          { length: MAX_AGENT_CAPABILITIES_COUNT + 1 },
          () => "cap",
        ),
      }),
    ).rejects.toThrow(/Agent capabilities must contain/);

    await expect(
      handlerOf(registerAgent)(ctx, {
        name: "Agent",
        type: "coder",
        capabilities: ["ok", "c".repeat(MAX_AGENT_CAPABILITY_LENGTH + 1)],
      }),
    ).rejects.toThrow(/Agent capabilities item must be/);

    expect(ctx.db.insert).not.toHaveBeenCalled();

    const agent = await handlerOf(registerAgent)(ctx, {
      name: "a".repeat(MAX_AGENT_NAME_LENGTH),
      type: "t".repeat(MAX_AGENT_TYPE_LENGTH),
      capabilities: Array.from({ length: MAX_AGENT_CAPABILITIES_COUNT }, () =>
        "c".repeat(MAX_AGENT_CAPABILITY_LENGTH),
      ),
    });
    expect(agent).toMatchObject({ _id: "agent_1" });
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });
});

describe("convex/comments.ts addComment length validation", () => {
  function createCommentCtx() {
    const docs = new Map<string, Record<string, unknown>>([
      [
        "task_1",
        {
          _id: "task_1",
          ownerUserId: "user_1",
          title: "Task",
          type: "coding",
          status: "in_progress",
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
        insert: vi.fn(async (_table: string, doc: Record<string, unknown>) => {
          docs.set("comment_1", { _id: "comment_1", ...doc });
          return "comment_1";
        }),
        normalizeId: vi.fn((_table: string, id: string) => id),
      },
    };
  }

  it("rejects oversized type and message without inserting and accepts boundary values", async () => {
    const ctx = createCommentCtx();

    await expect(
      handlerOf(addComment)(ctx, {
        taskId: "task_1",
        authorType: "user",
        type: "t".repeat(MAX_COMMENT_TYPE_LENGTH + 1),
        message: "Normal comment",
      }),
    ).rejects.toThrow(/Comment type must be/);

    await expect(
      handlerOf(addComment)(ctx, {
        taskId: "task_1",
        authorType: "user",
        type: "note",
        message: "m".repeat(MAX_COMMENT_MESSAGE_LENGTH + 1),
      }),
    ).rejects.toThrow(/Comment message must be/);

    expect(ctx.db.insert).not.toHaveBeenCalled();

    const comment = await handlerOf(addComment)(ctx, {
      taskId: "task_1",
      authorType: "user",
      type: "t".repeat(MAX_COMMENT_TYPE_LENGTH),
      message: "m".repeat(MAX_COMMENT_MESSAGE_LENGTH),
    });
    expect(comment).toMatchObject({ _id: "comment_1" });
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });
});

describe("All nine public Convex mutations reject 100k-char strings and 10k-item arrays", () => {
  it("fails closed with zero inserts or patches across all nine handlers", async () => {
    const userId = "user_1";
    const projectId = "proj_1";
    const agentId = "agent_1";
    const claimedTaskId = "task_claimed";
    const failTaskId = "task_fail";
    const pomotaskId = "task_pomo";

    const docs = new Map<string, Record<string, unknown>>([
      [projectId, { _id: projectId, ownerUserId: userId, baseBranch: "main" }],
      [agentId, { _id: agentId, ownerUserId: userId, name: "Agent" }],
      [
        claimedTaskId,
        {
          _id: claimedTaskId,
          projectId,
          ownerUserId: userId,
          type: "coding",
          status: "in_progress",
          claimedBy: agentId,
          retryCount: 0,
          maxRetries: 3,
        },
      ],
      [
        failTaskId,
        {
          _id: failTaskId,
          projectId,
          ownerUserId: userId,
          type: "coding",
          status: "in_progress",
          claimedBy: agentId,
          retryCount: 0,
          maxRetries: 3,
        },
      ],
      [
        pomotaskId,
        {
          _id: pomotaskId,
          projectId,
          ownerUserId: userId,
          type: "pomotask",
          status: "pending",
          title: "Pomo Task",
        },
      ],
    ]);

    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: `${userId}|session-1` })),
      },
      db: {
        get: vi.fn(async (id: string) => {
          const doc = docs.get(id);
          return doc ? { ...doc } : null;
        }),
        insert: vi.fn(async () => "inserted_id"),
        patch: vi.fn(async () => undefined),
        query: vi.fn(() => ({
          withIndex: vi.fn(() => ({
            first: vi.fn(async () => null),
          })),
        })),
        normalizeId: vi.fn((_table: string, id: string) => id),
      },
    };

    const oversizedString = "A".repeat(100_000);
    const oversizedArray = Array.from({ length: 10_000 }, () => "cap");

    await expect(
      handlerOf(registerAgent)(ctx, {
        name: oversizedString,
        type: oversizedString,
        capabilities: oversizedArray,
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(addComment)(ctx, {
        taskId: claimedTaskId,
        authorType: "user",
        type: oversizedString,
        message: oversizedString,
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(createTask)(ctx, {
        projectId,
        title: "Normal title",
        type: oversizedString,
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(reportProgress)(ctx, {
        taskId: claimedTaskId,
        agentId,
        message: oversizedString,
        level: "info",
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(completeTask)(ctx, {
        taskId: claimedTaskId,
        agentId,
        prUrl: oversizedString,
        commitSha: oversizedString,
        resultType: oversizedString,
        resultPayload: oversizedString,
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(failTask)(ctx, {
        taskId: failTaskId,
        agentId,
        reason: oversizedString,
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(updatePomotaskTask)(ctx, {
        taskId: pomotaskId,
        status: oversizedString,
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(migrateUserTask)(ctx, {
        projectId,
        ownerUserId: userId,
        title: "Migrated task",
        estimatedPomodoros: 1,
        realPomodoros: 0,
        status: oversizedString,
        createdAt: Date.now(),
        externalId: oversizedString,
      }),
    ).rejects.toThrow();

    await expect(
      handlerOf(migrateUserProject)(ctx, {
        ownerUserId: userId,
        externalId: oversizedString,
        name: "Migrated project",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      }),
    ).rejects.toThrow();

    expect(ctx.db.insert).not.toHaveBeenCalled();
    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.db.query).not.toHaveBeenCalled();
  });
});
