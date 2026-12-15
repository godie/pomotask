import { describe, it, expect, vi } from "vitest";

// Mock the Convex server module
vi.mock("convex/server", () => ({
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
}));

// Mock v from convex/values
vi.mock("convex/values", () => ({
  v: {
    id: (table: string) => ({ t: "id", table }),
    string: () => ({ t: "string" }),
    optional: (val: any) => ({ t: "optional", inner: val }),
    number: () => ({ t: "number" }),
    null: () => ({ t: "null" }),
    boolean: () => ({ t: "boolean" }),
    array: (val: any) => ({ t: "array", inner: val }),
    union: (...vals: any[]) => ({ t: "union", variants: vals }),
    literal: (val: string) => ({ t: "literal", value: val }),
    object: (fields: any) => ({ t: "object", fields }),
  },
}));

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
  canAccessTask,
  canAccessPomotaskTask,
  updatePomotaskTask,
  completePomotaskPomodoro,
  reportProgress,
  migrateUserTask,
  listAllPomotaskTasks,
} from "../../../convex/tasks";
import { migrateUserProject } from "../../../convex/projects";
import { resetStuckTasks } from "../../../convex/watchdog";

describe("canAccessTask", () => {
  it("allows the owner", () => {
    expect(canAccessTask("user-1", "user-1")).toBe(true);
  });
  it("denies a different user", () => {
    expect(canAccessTask("user-1", "user-2")).toBe(false);
  });
  it("allows legacy ownerless tasks for any authenticated user", () => {
    expect(canAccessTask(undefined, "user-1")).toBe(true);
  });
});

describe("canAccessPomotaskTask", () => {
  it("allows a pomotask owned by the caller", () => {
    expect(
      canAccessPomotaskTask({ type: "pomotask", ownerUserId: "user-1" }, "user-1"),
    ).toBe(true);
  });
  it("allows a legacy ownerless pomotask for any authenticated user", () => {
    expect(canAccessPomotaskTask({ type: "pomotask" }, "user-1")).toBe(true);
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
          userId ? { subject: userId } : null,
        ),
      },
      db: {
        get: vi.fn(async () => task),
        patch: vi.fn(async () => undefined),
        insert: vi.fn(async () => "session-1"),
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

  it("updatePomotaskTask claims an ownerless pomotask for the caller", async () => {
    const ctx = mockCtx({ type: "pomotask", status: "pending" });
    await handlerOf(updatePomotaskTask)(ctx, {
      taskId: "t1",
      status: "in_progress",
    });
    expect(ctx.db.patch).toHaveBeenCalledWith(
      "t1",
      expect.objectContaining({ ownerUserId: "user-1", status: "in_progress" }),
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
});

describe("agent progress + watchdog guard", () => {
  const handlerOf = (fn: unknown) =>
    (fn as { handler: (ctx: unknown, args: Record<string, unknown>) => Promise<unknown> }).handler;

  it("reportProgress refreshes startedAt for the claiming agent", async () => {
    const ctx = {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1" })),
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
        getUserIdentity: vi.fn(async () => ({ subject: "user-1" })),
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
            collect: vi.fn(async () => [stuck]),
          })),
        })),
        patch: vi.fn(async () => undefined),
        insert: vi.fn(async () => "log-1"),
      },
    };
    await handlerOf(resetStuckTasks)(ctx, {});
    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();
  });
});

describe("migration dedupe by externalId", () => {
  const handlerOf = (fn: unknown) =>
    (fn as { handler: (ctx: unknown, args: Record<string, unknown>) => Promise<unknown> }).handler;

  function dedupeCtx(existing: unknown) {
    return {
      auth: {
        getUserIdentity: vi.fn(async () => ({ subject: "user-1" })),
      },
      db: {
        query: vi.fn(() => ({
          filter: vi.fn(() => ({
            first: vi.fn(async () => existing),
          })),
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
    expect(ctx.db.insert).not.toHaveBeenCalled();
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
    expect(ctx.db.insert).not.toHaveBeenCalled();
  });
});

describe("listAllPomotaskTasks handler", () => {
  const handlerOf = (fn: unknown) =>
    (fn as { handler: (ctx: unknown, args: Record<string, unknown>) => Promise<unknown> }).handler;

  function listCtx(owned: unknown[], legacy: unknown[], userId: string | null = "user-1") {
    const chain = (docs: unknown[]) => ({
      withIndex: vi.fn(() => ({
        filter: vi.fn(() => ({
          order: vi.fn(() => ({ take: vi.fn(async () => docs) })),
        })),
      })),
      filter: vi.fn(() => ({
        order: vi.fn(() => ({ take: vi.fn(async () => docs) })),
      })),
    });
    return {
      auth: {
        getUserIdentity: vi.fn(async () => (userId ? { subject: userId } : null)),
      },
      db: {
        query: vi.fn().mockReturnValueOnce(chain(owned)).mockReturnValueOnce(chain(legacy)),
      },
    };
  }

  it("merges owned and legacy, dedupes by id, newest first", async () => {
    const owned = [
      { _id: "a", _creationTime: 200, title: "owned-a" },
      { _id: "b", _creationTime: 100, title: "owned-b" },
    ];
    const legacy = [
      { _id: "c", _creationTime: 300, title: "legacy-c" },
      { _id: "a", _creationTime: 999, title: "legacy-dupe-a" },
    ];
    const ctx = listCtx(owned, legacy);
    const result = (await handlerOf(listAllPomotaskTasks)(ctx, {})) as Array<{
      _id: string;
      title: string;
    }>;
    expect(result.map((d) => d._id)).toEqual(["c", "a", "b"]);
    expect(result.find((d) => d._id === "a")?.title).toBe("owned-a");
  });

  it("returns [] and never queries when unauthenticated", async () => {
    const ctx = listCtx([], [], null);
    const result = await handlerOf(listAllPomotaskTasks)(ctx, {});
    expect(result).toEqual([]);
    expect(ctx.db.query).not.toHaveBeenCalled();
  });
});
