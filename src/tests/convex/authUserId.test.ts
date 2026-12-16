import { describe, it, expect } from "vitest";
import { getCurrentUserId } from "../../../convex/users";
import {
  createProject,
  deleteProject,
  getProject,
  listProjects,
  migrateUserProject,
  updateProject,
} from "../../../convex/projects";
import {
  completePomotaskPomodoro,
  createPomotaskTask,
  getPomotaskTask,
  listAllPomotaskTasks,
  listFocusSessions,
  listPomotaskTasksByProject,
  migrateUserTask,
} from "../../../convex/tasks";

type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
const realHandlerOf = (fn: unknown) => (fn as { _handler: Handler })._handler;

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

function makeSubjectCtx(
  db: ReturnType<typeof createMemoryDb>,
  subject: string | null,
) {
  return {
    auth: {
      getUserIdentity: async () => (subject ? { subject } : null),
    },
    db,
  };
}

describe("getAuthUserId adoption across real Convex handlers", () => {
  const USER_ID = "user_canary_1";
  const SUBJECT_1 = `${USER_ID}|session_canary_1`;
  const SUBJECT_2 = `${USER_ID}|session_canary_2`;

  it("returns canonical userId without session ID from users.getCurrentUserId and null when unauthenticated", async () => {
    const db = createMemoryDb();
    const ctx1 = makeSubjectCtx(db, SUBJECT_1);
    const ctx2 = makeSubjectCtx(db, SUBJECT_2);
    const unauthCtx = makeSubjectCtx(db, null);

    const id1 = await realHandlerOf(getCurrentUserId)(ctx1, {});
    const id2 = await realHandlerOf(getCurrentUserId)(ctx2, {});
    const unauth = await realHandlerOf(getCurrentUserId)(unauthCtx, {});

    expect(id1).toBe(USER_ID);
    expect(id1).not.toContain("|");
    expect(id2).toBe(USER_ID);
    expect(unauth).toBeNull();
  });

  it("persists canonical ownerUserId and preserves cross-session access for projects, tasks, and focus sessions", async () => {
    const db = createMemoryDb();
    const ctx1 = makeSubjectCtx(db, SUBJECT_1);
    const ctx2 = makeSubjectCtx(db, SUBJECT_2);

    // Create project in session 1
    const createdProjId = await realHandlerOf(createProject)(ctx1, {
      name: "Canary Project",
    });
    const storedProj = await db.get(createdProjId);
    expect(storedProj?.ownerUserId).toBe(USER_ID);

    // Read, list, and update project in session 2
    const listedInSession2 = await realHandlerOf(listProjects)(ctx2, {});
    expect(listedInSession2).toEqual([storedProj]);

    const fetchedInSession2 = await realHandlerOf(getProject)(ctx2, {
      projectId: createdProjId,
    });
    expect(fetchedInSession2).toEqual(storedProj);

    const updatedInSession2 = await realHandlerOf(updateProject)(ctx2, {
      projectId: createdProjId,
      name: "Canary Project Renamed",
    });
    expect(updatedInSession2.name).toBe("Canary Project Renamed");

    // Create task & complete pomodoro in session 1, read in session 2
    const taskId = await realHandlerOf(createPomotaskTask)(ctx1, {
      projectId: createdProjId,
      title: "Canary Task",
      estimatedPomodoros: 2,
    });
    const storedTask = await db.get(taskId);
    expect(storedTask?.ownerUserId).toBe(USER_ID);

    const sessionId = await realHandlerOf(completePomotaskPomodoro)(ctx1, {
      taskId,
      startedAt: 1000,
      durationSeconds: 1500,
    });
    const storedSession = await db.get(sessionId);
    expect(storedSession?.ownerUserId).toBe(USER_ID);

    const allTasksInSession2 = await realHandlerOf(listAllPomotaskTasks)(
      ctx2,
      {},
    );
    expect(allTasksInSession2.map((t: any) => t._id)).toEqual([taskId]);

    const projTasksInSession2 = await realHandlerOf(listPomotaskTasksByProject)(
      ctx2,
      { projectId: createdProjId },
    );
    expect(projTasksInSession2.map((t: any) => t._id)).toEqual([taskId]);

    const taskInSession2 = await realHandlerOf(getPomotaskTask)(ctx2, {
      taskId,
    });
    expect(taskInSession2?._id).toBe(taskId);

    const focusSessionsInSession2 = await realHandlerOf(listFocusSessions)(
      ctx2,
      {},
    );
    expect(focusSessionsInSession2.map((s: any) => s._id)).toEqual([sessionId]);

    // Delete project in session 2
    await realHandlerOf(deleteProject)(ctx2, { projectId: createdProjId });
    expect(await db.get(createdProjId)).toBeNull();
  });

  it("authorizes migrateUserProject, createPomotaskTask, and migrateUserTask with canonical USER_ID under userId|sessionId subject", async () => {
    const db = createMemoryDb();
    db.seed("projects", "proj_canary_1", {
      ownerUserId: USER_ID,
      name: "Seeded Canary Project",
      color: "#6366f1",
      createdAt: 1,
      updatedAt: 1,
    });
    const ctx1 = makeSubjectCtx(db, SUBJECT_1);

    const migratedProjId = await realHandlerOf(migrateUserProject)(ctx1, {
      ownerUserId: USER_ID,
      name: "Migrated",
      createdAt: 1,
      updatedAt: 1,
    });
    expect((await db.get(migratedProjId))?.ownerUserId).toBe(USER_ID);

    const createdTaskId = await realHandlerOf(createPomotaskTask)(ctx1, {
      projectId: "proj_canary_1",
      title: "Canary Task",
      estimatedPomodoros: 2,
    });
    expect((await db.get(createdTaskId))?.ownerUserId).toBe(USER_ID);

    const migratedTaskId = await realHandlerOf(migrateUserTask)(ctx1, {
      projectId: "proj_canary_1",
      ownerUserId: USER_ID,
      title: "Migrated Task",
      estimatedPomodoros: 1,
      realPomodoros: 0,
      status: "pending",
      createdAt: 1,
    });
    expect((await db.get(migratedTaskId))?.ownerUserId).toBe(USER_ID);

    // Passing raw SUBJECT_1 or a different user ID as ownerUserId must fail
    await expect(
      realHandlerOf(migrateUserProject)(ctx1, {
        ownerUserId: SUBJECT_1,
        name: "Bad Owner",
        createdAt: 1,
        updatedAt: 1,
      }),
    ).rejects.toThrow("Not authenticated");

    await expect(
      realHandlerOf(migrateUserTask)(ctx1, {
        projectId: "proj_canary_1",
        ownerUserId: SUBJECT_1,
        title: "Bad Owner Task",
        estimatedPomodoros: 1,
        realPomodoros: 0,
        status: "pending",
        createdAt: 1,
      }),
    ).rejects.toThrow("Not authenticated");
  });

  it("preserves fail-closed behavior for unauthenticated callers", async () => {
    const db = createMemoryDb();
    const unauthCtx = makeSubjectCtx(db, null);

    expect(await realHandlerOf(getCurrentUserId)(unauthCtx, {})).toBeNull();
    expect(await realHandlerOf(listProjects)(unauthCtx, {})).toEqual([]);
    expect(
      await realHandlerOf(getProject)(unauthCtx, { projectId: "proj_1" }),
    ).toBeNull();
    expect(await realHandlerOf(listAllPomotaskTasks)(unauthCtx, {})).toEqual(
      [],
    );
    expect(
      await realHandlerOf(listPomotaskTasksByProject)(unauthCtx, {
        projectId: "proj_1",
      }),
    ).toEqual([]);
    expect(
      await realHandlerOf(getPomotaskTask)(unauthCtx, { taskId: "task_1" }),
    ).toBeNull();
    expect(await realHandlerOf(listFocusSessions)(unauthCtx, {})).toEqual([]);

    await expect(
      realHandlerOf(createProject)(unauthCtx, { name: "Unauth" }),
    ).rejects.toThrow("Not authenticated");
    await expect(
      realHandlerOf(migrateUserProject)(unauthCtx, {
        ownerUserId: USER_ID,
        name: "Unauth",
        createdAt: 1,
        updatedAt: 1,
      }),
    ).rejects.toThrow("Not authenticated");
    await expect(
      realHandlerOf(migrateUserTask)(unauthCtx, {
        projectId: "proj_1",
        ownerUserId: USER_ID,
        title: "Unauth",
        estimatedPomodoros: 1,
        realPomodoros: 0,
        status: "pending",
        createdAt: 1,
      }),
    ).rejects.toThrow("Not authenticated");
  });
});
