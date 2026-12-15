import { describe, it, expect, vi } from "vitest";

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

import {
  createTask,
  claimTask,
  reportProgress,
  completeTask,
  failTask,
  listByProject,
  listByStatus,
  getTask,
  createPomotaskTask,
} from "../../../convex/tasks";
import {
  registerAgent,
  heartbeatAgent,
  getAgentStatus,
} from "../../../convex/agents";
import { addComment, listComments } from "../../../convex/comments";

type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

type Doc = Record<string, any> & { _id: string; _creationTime: number };

function createMemoryDb() {
  let seq = 1;
  const tables = new Map<string, Map<string, Doc>>();
  const idToTable = new Map<string, string>();

  function getTable(name: string) {
    let table = tables.get(name);
    if (!table) {
      table = new Map<string, Doc>();
      tables.set(name, table);
    }
    return table;
  }

  function makeQuery(docs: Doc[]) {
    const predicates: Array<(doc: Doc) => boolean> = [];
    let desc = false;

    const evalExpr = (doc: Doc, expr: any): any => {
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
      collect: async () => run(),
      first: async () => run()[0] ?? null,
    };

    return builder;
  }

  return {
    insert: async (tableName: string, doc: Record<string, any>) => {
      const id = `${tableName}_${String(seq++)}`;
      const record: Doc = { ...doc, _id: id, _creationTime: Date.now() + seq };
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
    query: (tableName: string) => {
      return makeQuery([...getTable(tableName).values()]);
    },
  };
}

function makeCtx(db: ReturnType<typeof createMemoryDb>, userId: string | null) {
  return {
    auth: {
      getUserIdentity: async () => (userId ? { subject: userId } : null),
    },
    db,
  };
}

describe("Authentication and tenant ownership across all 13 public endpoints", () => {
  it("rejects unauthenticated callers on all 13 handlers", async () => {
    const db = createMemoryDb();
    const victimCtx = makeCtx(db, "user-victim");
    const unauthCtx = makeCtx(db, null);

    const victimProjectId = await db.insert("projects", {
      ownerUserId: "user-victim",
      name: "Victim Project",
    });
    const victimTaskId = await handlerOf(createPomotaskTask)(victimCtx, {
      projectId: victimProjectId,
      title: "CANARY_PRIVATE_TASK",
      estimatedPomodoros: 2,
    });
    const victimAgent = await handlerOf(registerAgent)(victimCtx, {
      name: "victim-agent",
      type: "coding",
      capabilities: ["ts"],
    });

    const calls: Array<[string, Promise<unknown>]> = [
      [
        "createTask",
        handlerOf(createTask)(unauthCtx, {
          projectId: victimProjectId,
          title: "Injected",
          type: "coding",
        }),
      ],
      [
        "claimTask",
        handlerOf(claimTask)(unauthCtx, {
          agentId: victimAgent._id,
          type: "pomotask",
        }),
      ],
      [
        "reportProgress",
        handlerOf(reportProgress)(unauthCtx, {
          taskId: victimTaskId,
          agentId: victimAgent._id,
          message: "injected",
          level: "info",
        }),
      ],
      [
        "completeTask",
        handlerOf(completeTask)(unauthCtx, {
          taskId: victimTaskId,
          agentId: victimAgent._id,
          resultPayload: "CANARY_OVERWRITE",
        }),
      ],
      [
        "failTask",
        handlerOf(failTask)(unauthCtx, {
          taskId: victimTaskId,
          agentId: victimAgent._id,
          reason: "sabotage",
        }),
      ],
      [
        "listByProject",
        handlerOf(listByProject)(unauthCtx, { projectId: victimProjectId }),
      ],
      [
        "listByStatus",
        handlerOf(listByStatus)(unauthCtx, { status: "pending" }),
      ],
      ["getTask", handlerOf(getTask)(unauthCtx, { taskId: victimTaskId })],
      [
        "registerAgent",
        handlerOf(registerAgent)(unauthCtx, {
          name: "canary-agent",
          type: "pomotask",
          capabilities: [],
        }),
      ],
      [
        "heartbeatAgent",
        handlerOf(heartbeatAgent)(unauthCtx, { agentId: victimAgent._id }),
      ],
      [
        "getAgentStatus",
        handlerOf(getAgentStatus)(unauthCtx, { agentId: victimAgent._id }),
      ],
      [
        "addComment",
        handlerOf(addComment)(unauthCtx, {
          taskId: victimTaskId,
          authorId: "user-victim",
          authorType: "user",
          type: "comment",
          message: "CANARY_SPOOFED_COMMENT",
        }),
      ],
      [
        "listComments",
        handlerOf(listComments)(unauthCtx, { taskId: victimTaskId }),
      ],
    ];

    expect(calls).toHaveLength(13);
    for (const [, promise] of calls) {
      await expect(promise).rejects.toThrow("Not authenticated");
    }
  });

  it("blocks cross-tenant reads and writes between user A and user B", async () => {
    const db = createMemoryDb();
    const userACtx = makeCtx(db, "user-a");
    const userBCtx = makeCtx(db, "user-b");

    const projectB = await db.insert("projects", {
      ownerUserId: "user-b",
      name: "B Project",
    });
    const agentB = await handlerOf(registerAgent)(userBCtx, {
      name: "agent-b",
      type: "coding",
      capabilities: ["ts"],
    });
    const taskBId = await handlerOf(createTask)(userBCtx, {
      projectId: projectB,
      title: "B Task",
      type: "coding",
    });
    await handlerOf(claimTask)(userBCtx, {
      agentId: agentB._id,
      type: "coding",
    });
    const commentB = await handlerOf(addComment)(userBCtx, {
      taskId: taskBId,
      authorType: "user",
      type: "comment",
      message: "Secret B comment",
    });

    const projectA = await db.insert("projects", {
      ownerUserId: "user-a",
      name: "A Project",
    });
    const agentA = await handlerOf(registerAgent)(userACtx, {
      name: "agent-a",
      type: "coding",
      capabilities: ["ts"],
    });
    const taskAId = await handlerOf(createTask)(userACtx, {
      projectId: projectA,
      title: "A Task",
      type: "coding",
    });

    // User A cannot create a task in B's project
    await expect(
      handlerOf(createTask)(userACtx, {
        projectId: projectB,
        title: "Hijack",
        type: "coding",
      }),
    ).rejects.toThrow("Not authorized");

    // User A cannot list B's project tasks or get B's task
    await expect(
      handlerOf(listByProject)(userACtx, { projectId: projectB }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(getTask)(userACtx, { taskId: taskBId }),
    ).rejects.toThrow("Not authorized");

    // listByStatus strictly filters to caller's tasks
    const userAInProgress = await handlerOf(listByStatus)(userACtx, {
      status: "in_progress",
    });
    expect(userAInProgress).toEqual([]);
    const userAPending = await handlerOf(listByStatus)(userACtx, {
      status: "pending",
    });
    expect(userAPending.map((t: any) => t._id)).toEqual([taskAId]);

    // User A cannot heartbeat or inspect B's agent
    await expect(
      handlerOf(heartbeatAgent)(userACtx, { agentId: agentB._id }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(getAgentStatus)(userACtx, { agentId: agentB._id }),
    ).rejects.toThrow("Not authorized");

    // User A cannot claim using B's agent
    await expect(
      handlerOf(claimTask)(userACtx, {
        agentId: agentB._id,
        type: "coding",
      }),
    ).rejects.toThrow("Not authorized");

    // User A cannot claim B's pending task with A's own agent
    const pendingTaskBId = await handlerOf(createTask)(userBCtx, {
      projectId: projectB,
      title: "B Pending",
      type: "review",
    });
    expect(pendingTaskBId).toBeTruthy();
    const claimedByA = await handlerOf(claimTask)(userACtx, {
      agentId: agentA._id,
      type: "review",
    });
    expect(claimedByA).toBeNull();

    // User A cannot reportProgress, completeTask, or failTask on B's task
    for (const fn of [reportProgress, completeTask, failTask]) {
      const extraArgs =
        fn === reportProgress
          ? { message: "spoof", level: "info" }
          : fn === failTask
            ? { reason: "spoof" }
            : { resultPayload: "spoof" };
      await expect(
        handlerOf(fn)(userACtx, {
          taskId: taskBId,
          agentId: agentB._id,
          ...extraArgs,
        }),
      ).rejects.toThrow("Not authorized");
      await expect(
        handlerOf(fn)(userACtx, {
          taskId: taskBId,
          agentId: agentA._id,
          ...extraArgs,
        }),
      ).rejects.toThrow("Not authorized");
    }

    // User A cannot comment on or list comments for B's task
    await expect(
      handlerOf(addComment)(userACtx, {
        taskId: taskBId,
        authorId: "user-b",
        authorType: "user",
        type: "comment",
        message: "Spoofed",
      }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(listComments)(userACtx, { taskId: taskBId }),
    ).rejects.toThrow("Not authorized");

    // User A cannot spoof B's agent or reference B's parentCommentId on A's task
    await expect(
      handlerOf(addComment)(userACtx, {
        taskId: taskAId,
        authorId: agentB._id,
        authorType: "agent",
        type: "comment",
        message: "Spoofed agent",
      }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(addComment)(userACtx, {
        taskId: taskAId,
        authorType: "user",
        type: "comment",
        message: "Cross-task parent",
        parentCommentId: commentB._id,
      }),
    ).rejects.toThrow("Not authorized");
  });

  it("prevents claimTask from claiming pomotask tasks and ignores spoofed owner/author args", async () => {
    const db = createMemoryDb();
    const userCtx = makeCtx(db, "user-1");

    const projectId = await db.insert("projects", {
      ownerUserId: "user-1",
      name: "My Project",
    });
    const pomoTaskId = await handlerOf(createPomotaskTask)(userCtx, {
      projectId,
      title: "Private Pomodoro",
      estimatedPomodoros: 2,
    });
    const agent = await handlerOf(registerAgent)(userCtx, {
      name: "my-agent",
      type: "coding",
      capabilities: [],
    });

    // claimTask rejects type === "pomotask"
    await expect(
      handlerOf(claimTask)(userCtx, {
        agentId: agent._id,
        type: "pomotask",
      }),
    ).rejects.toThrow("Not authorized");

    // createTask ignores client-supplied ownerUserId
    const createdTaskId = await handlerOf(createTask)(userCtx, {
      projectId,
      ownerUserId: "user-spoofed",
      title: "Agent Task",
      type: "coding",
    });
    const createdTask = await handlerOf(getTask)(userCtx, {
      taskId: createdTaskId,
    });
    expect(createdTask.ownerUserId).toBe("user-1");
    expect(createdTask.createdBy).toBe("user-1");

    // addComment ignores client-supplied authorId when authorType === "user"
    const userComment = await handlerOf(addComment)(userCtx, {
      taskId: pomoTaskId,
      authorId: "user-spoofed",
      authorType: "user",
      type: "comment",
      message: "Legit note",
    });
    expect(userComment.authorId).toBe("user-1");

    // addComment rejects unknown authorType
    await expect(
      handlerOf(addComment)(userCtx, {
        taskId: pomoTaskId,
        authorId: "admin",
        authorType: "system",
        type: "comment",
        message: "Bad type",
      }),
    ).rejects.toThrow("Not authorized");
  });

  it("supports the full authenticated agent task lifecycle for the owner", async () => {
    const db = createMemoryDb();
    const userCtx = makeCtx(db, "user-1");

    const projectId = await db.insert("projects", {
      ownerUserId: "user-1",
      name: "Agent Project",
      baseBranch: "main",
    });

    const agent = await handlerOf(registerAgent)(userCtx, {
      name: "worker-1",
      type: "coding",
      capabilities: ["typescript"],
    });
    expect(agent.ownerUserId).toBe("user-1");

    const hb = await handlerOf(heartbeatAgent)(userCtx, {
      agentId: agent._id,
    });
    expect(hb.status).toBe("alive");

    const taskId = await handlerOf(createTask)(userCtx, {
      projectId,
      title: "Implement auth",
      type: "coding",
    });

    const projectTasks = await handlerOf(listByProject)(userCtx, { projectId });
    expect(projectTasks).toHaveLength(1);
    expect(projectTasks[0]._id).toBe(taskId);

    const claimed = await handlerOf(claimTask)(userCtx, {
      agentId: agent._id,
      type: "coding",
    });
    expect(claimed._id).toBe(taskId);
    expect(claimed.status).toBe("in_progress");
    expect(claimed.claimedBy).toBe(agent._id);

    await handlerOf(reportProgress)(userCtx, {
      taskId,
      agentId: agent._id,
      message: "Working on it",
      level: "info",
    });

    const agentComment = await handlerOf(addComment)(userCtx, {
      taskId,
      authorId: agent._id,
      authorType: "agent",
      type: "comment",
      message: "Progress update",
    });
    expect(agentComment.authorId).toBe(agent._id);

    const comments = await handlerOf(listComments)(userCtx, { taskId });
    expect(comments).toHaveLength(1);
    expect(comments[0].message).toBe("Progress update");

    await handlerOf(completeTask)(userCtx, {
      taskId,
      agentId: agent._id,
      resultPayload: "done",
    });

    const status = await handlerOf(getAgentStatus)(userCtx, {
      agentId: agent._id,
    });
    expect(status.tasksClaimed).toBe(1);
    expect(status.tasksCompleted).toBe(1);

    // Also verify failTask path
    const task2Id = await handlerOf(createTask)(userCtx, {
      projectId,
      title: "Flaky task",
      type: "coding",
    });
    await handlerOf(claimTask)(userCtx, {
      agentId: agent._id,
      type: "coding",
    });
    await handlerOf(failTask)(userCtx, {
      taskId: task2Id,
      agentId: agent._id,
      reason: "timeout",
    });
    const failedTask = await handlerOf(getTask)(userCtx, { taskId: task2Id });
    expect(failedTask.status).toBe("pending");
    expect(failedTask.retryCount).toBe(1);
  });

  it("denies access to legacy ownerless agent and task records on the 13 endpoints", async () => {
    const db = createMemoryDb();
    const userCtx = makeCtx(db, "user-1");

    const ownerlessAgentId = await db.insert("agents", {
      name: "legacy-agent",
      type: "coding",
      status: "active",
      capabilities: [],
      lastSeenAt: Date.now(),
    });
    const projectId = await db.insert("projects", {
      ownerUserId: "user-1",
      name: "Project",
    });
    const ownerlessTaskId = await db.insert("tasks", {
      projectId,
      title: "Legacy Task",
      type: "coding",
      status: "pending",
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: Date.now(),
    });

    await expect(
      handlerOf(heartbeatAgent)(userCtx, { agentId: ownerlessAgentId }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(getAgentStatus)(userCtx, { agentId: ownerlessAgentId }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(getTask)(userCtx, { taskId: ownerlessTaskId }),
    ).rejects.toThrow("Not authorized");
    await expect(
      handlerOf(listComments)(userCtx, { taskId: ownerlessTaskId }),
    ).rejects.toThrow("Not authorized");
  });
});
