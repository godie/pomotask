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
  createTask,
  claimTask,
  reportProgress,
  completeTask,
  failTask,
  listByProject,
  listByStatus,
  getTask,
  createPomotaskTask,
  completePomotaskPomodoro,
  migrateUserTask,
} from "../../../convex/tasks";
import { deleteProject, updateProject } from "../../../convex/projects";
import { requireOwnedRecord } from "../../../convex/lib/auth";
import {
  registerAgent,
  heartbeatAgent,
  getAgentStatus,
  MAX_AGENT_STATUS_TASKS,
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
      getUserIdentity: async () =>
        userId ? { subject: `${userId}|session-1` } : null,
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

async function captureErrorMessage(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
    throw new Error("Expected promise to reject");
  } catch (err) {
    return err instanceof Error ? err.message : String(err);
  }
}

describe("Uniform Not authorized errors across missing and cross-tenant IDs (CWE-209)", () => {
  it("returns identical Not authorized errors with zero writes or task queries for missing and victim IDs across all 5 mutations", async () => {
    const db = createMemoryDb();
    const victimCtx = makeCtx(db, "user-victim");

    const victimProjectId = await db.insert("projects", {
      ownerUserId: "user-victim",
      name: "Victim Project",
      color: "#6366f1",
      createdAt: 1000,
      updatedAt: 1000,
    });
    const victimTaskId = await handlerOf(createPomotaskTask)(victimCtx, {
      projectId: victimProjectId,
      title: "Victim Task",
      estimatedPomodoros: 2,
    });

    const insertSpy = vi.spyOn(db, "insert");
    const patchSpy = vi.spyOn(db, "patch");
    const deleteSpy = vi.spyOn(db, "delete");
    const querySpy = vi.spyOn(db, "query");

    const attackerCtx = {
      ...makeCtx(db, "user-attacker"),
      scheduler: { runAfter: vi.fn() },
    };

    const probes: Array<{
      name: string;
      fn: unknown;
      missingArgs: Record<string, unknown>;
      victimArgs: Record<string, unknown>;
    }> = [
      {
        name: "projects.updateProject",
        fn: updateProject,
        missingArgs: { projectId: "projects_missing_999", name: "Probe" },
        victimArgs: { projectId: victimProjectId, name: "Probe" },
      },
      {
        name: "projects.deleteProject",
        fn: deleteProject,
        missingArgs: { projectId: "projects_missing_999" },
        victimArgs: { projectId: victimProjectId },
      },
      {
        name: "tasks.createPomotaskTask",
        fn: createPomotaskTask,
        missingArgs: {
          projectId: "projects_missing_999",
          title: "Probe Task",
          estimatedPomodoros: 1,
        },
        victimArgs: {
          projectId: victimProjectId,
          title: "Probe Task",
          estimatedPomodoros: 1,
        },
      },
      {
        name: "tasks.completePomotaskPomodoro",
        fn: completePomotaskPomodoro,
        missingArgs: {
          taskId: "tasks_missing_999",
          startedAt: 1000,
          durationSeconds: 1500,
        },
        victimArgs: {
          taskId: victimTaskId,
          startedAt: 1000,
          durationSeconds: 1500,
        },
      },
      {
        name: "tasks.migrateUserTask",
        fn: migrateUserTask,
        missingArgs: {
          projectId: "projects_missing_999",
          ownerUserId: "user-attacker",
          externalId: "ext-probe-missing",
          title: "Probe Migrated",
          estimatedPomodoros: 1,
          realPomodoros: 0,
          status: "pending",
          createdAt: 1000,
        },
        victimArgs: {
          projectId: victimProjectId,
          ownerUserId: "user-attacker",
          externalId: "ext-probe-victim",
          title: "Probe Migrated",
          estimatedPomodoros: 1,
          realPomodoros: 0,
          status: "pending",
          createdAt: 1000,
        },
      },
    ];

    for (const probe of probes) {
      const missingErr = await captureErrorMessage(
        handlerOf(probe.fn)(attackerCtx, probe.missingArgs),
      );
      const victimErr = await captureErrorMessage(
        handlerOf(probe.fn)(attackerCtx, probe.victimArgs),
      );

      expect(missingErr, `${probe.name} missing ID`).toBe("Not authorized");
      expect(victimErr, `${probe.name} victim ID`).toBe("Not authorized");
      expect(missingErr, `${probe.name} oracle parity`).toBe(victimErr);
    }

    expect(insertSpy).not.toHaveBeenCalled();
    expect(patchSpy).not.toHaveBeenCalled();
    expect(deleteSpy).not.toHaveBeenCalled();
    expect(querySpy).not.toHaveBeenCalled();
    expect(attackerCtx.scheduler.runAfter).not.toHaveBeenCalled();
  });

  it("keeps completePomotaskPomodoro free-focus sessions working without a taskId", async () => {
    const db = createMemoryDb();
    const userCtx = makeCtx(db, "user-focus");

    const sessionId = await handlerOf(completePomotaskPomodoro)(userCtx, {
      startedAt: 1000,
      durationSeconds: 1500,
    });

    const session = await db.get(sessionId);
    expect(session).toMatchObject({
      ownerUserId: "user-focus",
      taskId: undefined,
      type: "focus",
      startedAt: 1000,
      durationSeconds: 1500,
    });
  });

  it("requireOwnedRecord fails closed for null, undefined, ownerless, and cross-tenant records and returns owned records", () => {
    expect(() => requireOwnedRecord(null, "user-1")).toThrow("Not authorized");
    expect(() => requireOwnedRecord(undefined, "user-1")).toThrow(
      "Not authorized",
    );
    expect(() =>
      requireOwnedRecord({ ownerUserId: undefined }, "user-1"),
    ).toThrow("Not authorized");
    expect(() => requireOwnedRecord({ ownerUserId: "" }, "user-1")).toThrow(
      "Not authorized",
    );
    expect(() =>
      requireOwnedRecord({ ownerUserId: "user-2" }, "user-1"),
    ).toThrow("Not authorized");

    const owned = { _id: "proj_1", ownerUserId: "user-1", name: "Mine" };
    expect(requireOwnedRecord(owned, "user-1")).toBe(owned);
  });
});

describe("Bounded indexed reads in getAgentStatus (CWE-770)", () => {
  it("uses by_owner_claimedBy index with a single bounded .take() and zero .collect() calls", async () => {
    const db = createMemoryDb();
    const userCtx = makeCtx(db, "user-scale");

    const agent = await handlerOf(registerAgent)(userCtx, {
      name: "scale-agent",
      type: "coding",
      capabilities: ["typescript"],
    });
    const otherAgent = await handlerOf(registerAgent)(userCtx, {
      name: "other-agent",
      type: "coding",
      capabilities: ["typescript"],
    });

    const SEED_TASKS = 1500;
    const CLAIMED_BY_AGENT = 1200;
    const COMPLETED_BY_AGENT = 600;

    for (let i = 0; i < SEED_TASKS; i++) {
      const isTargetAgent = i < CLAIMED_BY_AGENT;
      const isCompleted = i < COMPLETED_BY_AGENT;
      await db.insert("tasks", {
        ownerUserId: "user-scale",
        title: `Task ${String(i)}`,
        type: "coding",
        status: isCompleted ? "completed" : "in_progress",
        claimedBy: isTargetAgent
          ? agent._id
          : i % 2 === 0
            ? otherAgent._id
            : undefined,
        waitingForClarification: false,
        retryCount: 0,
        maxRetries: 3,
        createdAt: 1000 + i,
      });
    }

    const metrics = {
      collectCalls: 0,
      takeCalls: 0,
      takeLimits: [] as number[],
      indexNames: [] as string[],
      totalDocsScanned: 0,
    };

    const originalQuery = db.query;
    const instrumentedDb = {
      ...db,
      query: (tableName: string) => {
        if (tableName !== "tasks") {
          return originalQuery(tableName);
        }

        const baseBuilder = originalQuery(tableName);
        const indexPredicates: Array<(doc: Doc) => boolean> = [];
        const filterPredicates: Array<(doc: Doc) => boolean> = [];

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

        const allTasksPromise = originalQuery("tasks").collect();

        const wrappedBuilder: any = {
          withIndex: (name: string, fn: (q: any) => any) => {
            metrics.indexNames.push(name);
            const checks: Array<{ field: string; value: any }> = [];
            const indexQ: any = {
              eq: (field: string, value: any) => {
                checks.push({ field, value });
                return indexQ;
              },
            };
            fn(indexQ);
            indexPredicates.push((doc) =>
              checks.every(({ field, value }) => doc[field] === value),
            );
            baseBuilder.withIndex(name, fn);
            return wrappedBuilder;
          },
          filter: (fn: (q: any) => any) => {
            const expr = fn(qExpr);
            filterPredicates.push((doc) => Boolean(evalExpr(doc, expr)));
            baseBuilder.filter(fn);
            return wrappedBuilder;
          },
          order: (dir: "asc" | "desc") => {
            baseBuilder.order(dir);
            return wrappedBuilder;
          },
          take: async (n: number) => {
            metrics.takeCalls += 1;
            metrics.takeLimits.push(n);
            const allDocs: Doc[] = await allTasksPromise;
            let matched = 0;
            for (const doc of allDocs) {
              if (!indexPredicates.every((p) => p(doc))) continue;
              metrics.totalDocsScanned += 1;
              if (filterPredicates.every((p) => p(doc))) {
                matched += 1;
                if (matched >= n) break;
              }
            }
            return await baseBuilder.take(n);
          },
          collect: async () => {
            metrics.collectCalls += 1;
            const allDocs: Doc[] = await allTasksPromise;
            for (const doc of allDocs) {
              if (indexPredicates.every((p) => p(doc))) {
                metrics.totalDocsScanned += 1;
              }
            }
            return await baseBuilder.collect();
          },
          first: async () => await baseBuilder.first(),
        };

        return wrappedBuilder;
      },
    };

    const status = await handlerOf(getAgentStatus)(
      { ...userCtx, db: instrumentedDb },
      { agentId: agent._id },
    );

    expect(metrics.collectCalls).toBe(0);
    expect(metrics.takeCalls).toBe(1);
    expect(metrics.takeLimits).toEqual([MAX_AGENT_STATUS_TASKS]);
    expect(metrics.indexNames).toEqual(["by_owner_claimedBy"]);
    expect(metrics.totalDocsScanned).toBeLessThanOrEqual(
      MAX_AGENT_STATUS_TASKS,
    );
    expect(status.tasksClaimed).toBe(MAX_AGENT_STATUS_TASKS);
    expect(status.tasksCompleted).toBe(MAX_AGENT_STATUS_TASKS);
  });

  it("counts only tasks claimed by the requested agent when below the cap", async () => {
    const db = createMemoryDb();
    const userCtx = makeCtx(db, "user-counts");

    const agent1 = await handlerOf(registerAgent)(userCtx, {
      name: "agent-1",
      type: "coding",
      capabilities: ["ts"],
    });
    const agent2 = await handlerOf(registerAgent)(userCtx, {
      name: "agent-2",
      type: "coding",
      capabilities: ["ts"],
    });

    // 2 completed + 1 in_progress for agent1
    await db.insert("tasks", {
      ownerUserId: "user-counts",
      title: "A1 completed 1",
      type: "coding",
      status: "completed",
      claimedBy: agent1._id,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 1001,
    });
    await db.insert("tasks", {
      ownerUserId: "user-counts",
      title: "A1 completed 2",
      type: "coding",
      status: "completed",
      claimedBy: agent1._id,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 1002,
    });
    await db.insert("tasks", {
      ownerUserId: "user-counts",
      title: "A1 active",
      type: "coding",
      status: "in_progress",
      claimedBy: agent1._id,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 1003,
    });

    // Noise: completed task for agent2 and unclaimed completed task
    await db.insert("tasks", {
      ownerUserId: "user-counts",
      title: "A2 completed",
      type: "coding",
      status: "completed",
      claimedBy: agent2._id,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 1004,
    });
    await db.insert("tasks", {
      ownerUserId: "user-counts",
      title: "Unclaimed completed",
      type: "coding",
      status: "completed",
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: 1005,
    });

    const status = await handlerOf(getAgentStatus)(userCtx, {
      agentId: agent1._id,
    });
    expect(status.tasksClaimed).toBe(3);
    expect(status.tasksCompleted).toBe(2);
  });
});
