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
  createProject,
  deleteProject,
  deleteProjectTasksBatch,
  getProject,
  listProjects,
  migrateUserProject,
  updateProject,
} from "../../../convex/projects";
import { MUTATION_BATCH_SIZE } from "../../../convex/lib/batch";
import {
  MAX_EXTERNAL_ID_LENGTH,
  MAX_PROJECT_DESCRIPTION_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
} from "../../../convex/lib/validation";

type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;
const getProjectHandler = handlerOf(getProject);

type Doc = Record<string, any> & { _id: string; _creationTime: number };

function createMultiTableDb() {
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

  const get = vi.fn(async (id: string) => {
    const tableName = idToTable.get(id);
    if (!tableName) return null;
    const doc = getTable(tableName).get(id);
    return doc ? { ...doc } : null;
  });

  const normalizeId = vi.fn((tableName: string, id: string) => {
    return idToTable.get(id) === tableName ? id : null;
  });

  return {
    insert: (tableName: string, id: string, doc: Record<string, any>) => {
      const record: Doc = { ...doc, _id: id, _creationTime: Date.now() + seq++ };
      getTable(tableName).set(id, record);
      idToTable.set(id, tableName);
      return record;
    },
    get,
    normalizeId,
  };
}

function makeCtx(db: ReturnType<typeof createMultiTableDb>, userId: string | null) {
  return {
    auth: {
      getUserIdentity: vi.fn(async () =>
        userId ? { subject: `${userId}|session-1` } : null,
      ),
    },
    db,
  };
}

describe("convex/projects.ts getProject auth, table scoping, and ownership", () => {
  it("returns null for unauthenticated callers requesting a project ID", async () => {
    const db = createMultiTableDb();
    db.insert("projects", "proj_victim_canary_001", {
      ownerUserId: "user_victim_canary_001",
      name: "Victim Project",
      color: "#6366f1",
    });

    const ctx = makeCtx(db, null);
    const result = await getProjectHandler(ctx, {
      projectId: "proj_victim_canary_001",
    });

    expect(result).toBeNull();
    expect(db.get).not.toHaveBeenCalled();
  });

  it("returns null for unauthenticated callers requesting a cross-table users ID", async () => {
    const db = createMultiTableDb();
    db.insert("users", "user_victim_canary_001", {
      email: "victim@example.com",
      name: "Victim User",
    });

    const ctx = makeCtx(db, null);
    const result = await getProjectHandler(ctx, {
      projectId: "user_victim_canary_001",
    });

    expect(result).toBeNull();
    expect(db.get).not.toHaveBeenCalled();
  });

  it("returns null for authenticated non-owners requesting another user's project", async () => {
    const db = createMultiTableDb();
    db.insert("projects", "proj_victim_canary_001", {
      ownerUserId: "user_victim_canary_001",
      name: "Victim Project",
      color: "#6366f1",
    });

    const ctx = makeCtx(db, "user_other_canary_002");
    const result = await getProjectHandler(ctx, {
      projectId: "proj_victim_canary_001",
    });

    expect(result).toBeNull();
    expect(db.normalizeId).toHaveBeenCalledWith(
      "projects",
      "proj_victim_canary_001",
    );
  });

  it("returns null for authenticated callers requesting cross-table IDs (users, tasks)", async () => {
    const db = createMultiTableDb();
    db.insert("users", "user_victim_canary_001", {
      email: "victim@example.com",
      name: "Victim User",
    });
    db.insert("tasks", "task_victim_canary_001", {
      ownerUserId: "user_victim_canary_001",
      title: "Private Task",
    });

    const ctx = makeCtx(db, "user_victim_canary_001");

    const userResult = await getProjectHandler(ctx, {
      projectId: "user_victim_canary_001",
    });
    const taskResult = await getProjectHandler(ctx, {
      projectId: "task_victim_canary_001",
    });

    expect(userResult).toBeNull();
    expect(taskResult).toBeNull();
    expect(db.normalizeId).toHaveBeenCalledWith(
      "projects",
      "user_victim_canary_001",
    );
    expect(db.normalizeId).toHaveBeenCalledWith(
      "projects",
      "task_victim_canary_001",
    );
    expect(db.get).not.toHaveBeenCalled();
  });

  it("returns null for malformed, empty, 'skip', or nonexistent project IDs", async () => {
    const db = createMultiTableDb();
    const ctx = makeCtx(db, "user_owner_001");

    for (const badId of ["", "skip", "not-a-valid-id", "proj_missing_999"]) {
      const result = await getProjectHandler(ctx, { projectId: badId });
      expect(result).toBeNull();
    }
    expect(db.get).not.toHaveBeenCalled();
  });

  it("denies access by default to legacy projects without ownerUserId", async () => {
    const db = createMultiTableDb();
    db.insert("projects", "proj_legacy_001", {
      name: "Legacy Ownerless Project",
      color: "#6366f1",
    });

    const ctx = makeCtx(db, "user_any_001");
    const result = await getProjectHandler(ctx, {
      projectId: "proj_legacy_001",
    });

    expect(result).toBeNull();
  });

  it("returns the project document for the authenticated owning user", async () => {
    const db = createMultiTableDb();
    const expected = db.insert("projects", "proj_owner_001", {
      ownerUserId: "user_owner_001",
      name: "Owner Project",
      description: "My private project",
      color: "#ff2d78",
      createdAt: 1000,
      updatedAt: 2000,
    });

    const ctx = makeCtx(db, "user_owner_001");
    const result = await getProjectHandler(ctx, {
      projectId: "proj_owner_001",
    });

    expect(result).toEqual(expected);
    expect(db.normalizeId).toHaveBeenCalledWith("projects", "proj_owner_001");
    expect(db.get).toHaveBeenCalledWith("proj_owner_001");
  });
});

interface StoredProject {
  _id: string;
  ownerUserId?: string;
  name: string;
  description?: string;
  color?: string;
  createdAt: number;
  updatedAt: number;
}

function createProjectCtx(
  initialProjects: StoredProject[],
  userId: string | null,
) {
  const store = new Map<string, StoredProject>(
    initialProjects.map((project) => [project._id, { ...project }]),
  );

  const db = {
    get: vi.fn(async (id: string) => {
      const doc = store.get(id);
      return doc ? { ...doc } : null;
    }),
    patch: vi.fn(async (id: string, patch: Record<string, unknown>) => {
      const current = store.get(id);
      if (!current) throw new Error(`Document ${id} not found`);
      store.set(id, { ...current, ...patch });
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
    store,
  };
}

describe("Convex projects.updateProject authorization", () => {
  const victimProject: StoredProject = {
    _id: "projects_1",
    ownerUserId: "users_owner",
    name: "Original Project",
    description: "Owner description",
    color: "#6366f1",
    createdAt: 1000,
    updatedAt: 1000,
  };

  it("rejects unauthenticated callers without modifying the project", async () => {
    const { ctx, store } = createProjectCtx([victimProject], null);

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: victimProject._id,
        name: "CANARY_MODIFIED_PROJECT",
      }),
    ).rejects.toThrow("Not authenticated");

    expect(ctx.db.get).not.toHaveBeenCalled();
    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(store.get(victimProject._id)).toEqual(victimProject);
  });

  it("rejects authenticated non-owners without modifying the project", async () => {
    const { ctx, store } = createProjectCtx(
      [victimProject],
      "users_other_non_owner",
    );

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: victimProject._id,
        name: "CANARY_CROSS_TENANT_PROJECT",
      }),
    ).rejects.toThrow("Not authorized");

    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(store.get(victimProject._id)).toEqual(victimProject);
  });

  it("rejects projects with missing or empty ownerUserId", async () => {
    const missingOwner: StoredProject = {
      ...victimProject,
      _id: "projects_missing_owner",
      ownerUserId: undefined,
    };
    const emptyOwner: StoredProject = {
      ...victimProject,
      _id: "projects_empty_owner",
      ownerUserId: "",
    };
    const { ctx, store } = createProjectCtx(
      [missingOwner, emptyOwner],
      "users_owner",
    );

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: missingOwner._id,
        name: "Attempted takeover",
      }),
    ).rejects.toThrow("Not authorized");

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: emptyOwner._id,
        name: "Attempted takeover",
      }),
    ).rejects.toThrow("Not authorized");

    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(store.get(missingOwner._id)).toEqual(missingOwner);
    expect(store.get(emptyOwner._id)).toEqual(emptyOwner);
  });

  it("throws Not authorized when an authenticated user targets a nonexistent project", async () => {
    const { ctx } = createProjectCtx([victimProject], "users_owner");

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: "projects_nonexistent",
        name: "Updated",
      }),
    ).rejects.toThrow("Not authorized");

    expect(ctx.db.patch).not.toHaveBeenCalled();
  });

  it("allows the authenticated project owner to update and returns the updated document", async () => {
    const { ctx, store } = createProjectCtx([victimProject], "users_owner");

    const updated = await handlerOf(updateProject)(ctx, {
      projectId: victimProject._id,
      name: "Renamed Project",
      description: "Updated description",
      color: "#10b981",
    });

    expect(ctx.db.patch).toHaveBeenCalledTimes(1);
    expect(updated).toMatchObject({
      _id: victimProject._id,
      ownerUserId: "users_owner",
      name: "Renamed Project",
      description: "Updated description",
      color: "#10b981",
    });
    expect(updated.updatedAt).toBeGreaterThanOrEqual(victimProject.updatedAt);
    expect(store.get(victimProject._id)).toEqual(updated);
  });
});

describe("Convex projects strict hex color validation", () => {
  const CSS_INJECTION_MARKER =
    "#ff2d78, transparent), url(https://canary.invalid/css-marker.png), linear-gradient(90deg, #ff2d78";

  const existingProject: StoredProject = {
    _id: "projects_hex_1",
    ownerUserId: "users_owner",
    name: "Hex Project",
    description: "Description",
    color: "#6366f1",
    createdAt: 1000,
    updatedAt: 1000,
  };

  function createFullProjectCtx(
    initialProjects: StoredProject[],
    userId: string | null,
  ) {
    const { ctx, store } = createProjectCtx(initialProjects, userId);
    let seq = 1;

    const insert = vi.fn(async (_table: string, doc: Record<string, any>) => {
      const id = `projects_inserted_${String(seq++)}`;
      const record = { ...doc, _id: id } as StoredProject;
      store.set(id, record);
      return id;
    });

    const query = vi.fn(() => ({
      withIndex: vi.fn(() => ({
        first: vi.fn(async () => null),
      })),
    }));

    return {
      ctx: {
        ...ctx,
        db: {
          ...ctx.db,
          insert,
          query,
        },
      },
      store,
    };
  }

  it("rejects non-hex and CSS injection marker colors in updateProject without patching", async () => {
    const { ctx, store } = createProjectCtx([existingProject], "users_owner");

    for (const invalidColor of [
      CSS_INJECTION_MARKER,
      "#fff",
      "red",
      "rgb(255, 0, 0)",
      "6366f1",
      "",
    ]) {
      await expect(
        handlerOf(updateProject)(ctx, {
          projectId: existingProject._id,
          color: invalidColor,
        }),
      ).rejects.toThrow(/Invalid project color/i);
    }

    expect(ctx.db.patch).not.toHaveBeenCalled();
    expect(store.get(existingProject._id)?.color).toBe("#6366f1");
  });

  it("leaves color untouched in updateProject when args.color is undefined", async () => {
    const { ctx } = createProjectCtx([existingProject], "users_owner");

    const updated = await handlerOf(updateProject)(ctx, {
      projectId: existingProject._id,
      name: "Renamed Only",
    });

    expect(ctx.db.patch).toHaveBeenCalledTimes(1);
    const patchArg = ctx.db.patch.mock.calls[0][1];
    expect(patchArg).not.toHaveProperty("color");
    expect(updated.color).toBe("#6366f1");
  });

  it("rejects invalid colors in createProject and defaults undefined to #6366f1", async () => {
    const { ctx, store } = createFullProjectCtx([], "users_owner");

    await expect(
      handlerOf(createProject)(ctx, {
        name: "Bad Color",
        color: CSS_INJECTION_MARKER,
      }),
    ).rejects.toThrow(/Invalid project color/i);

    await expect(
      handlerOf(createProject)(ctx, {
        name: "Short Hex",
        color: "#abc",
      }),
    ).rejects.toThrow(/Invalid project color/i);

    expect(ctx.db.insert).not.toHaveBeenCalled();

    const defaultId = await handlerOf(createProject)(ctx, {
      name: "Default Color",
    });
    expect(store.get(defaultId)?.color).toBe("#6366f1");

    const validId = await handlerOf(createProject)(ctx, {
      name: "Valid Color",
      color: "#ff2d78",
    });
    expect(store.get(validId)?.color).toBe("#ff2d78");
  });

  it("rejects invalid colors in migrateUserProject and accepts valid or undefined colors", async () => {
    const { ctx, store } = createFullProjectCtx([], "users_owner");

    await expect(
      handlerOf(migrateUserProject)(ctx, {
        ownerUserId: "users_owner",
        externalId: "ext-bad",
        name: "Migrated Bad",
        color: CSS_INJECTION_MARKER,
        createdAt: 1000,
        updatedAt: 1000,
      }),
    ).rejects.toThrow(/Invalid project color/i);

    expect(ctx.db.insert).not.toHaveBeenCalled();

    const defaultId = await handlerOf(migrateUserProject)(ctx, {
      ownerUserId: "users_owner",
      externalId: "ext-default",
      name: "Migrated Default",
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(store.get(defaultId)?.color).toBe("#6366f1");

    const validId = await handlerOf(migrateUserProject)(ctx, {
      ownerUserId: "users_owner",
      externalId: "ext-valid",
      name: "Migrated Valid",
      color: "#10B981",
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(store.get(validId)?.color).toBe("#10B981");
  });
});

interface StoredTask {
  _id: string;
  projectId: string;
  ownerUserId?: string;
  title: string;
}

function createDeleteProjectCtx(
  initialProjects: StoredProject[],
  initialTasks: StoredTask[],
  userId: string | null,
) {
  const projects = new Map<string, StoredProject>(
    initialProjects.map((project) => [project._id, { ...project }]),
  );
  const tasks = new Map<string, StoredTask>(
    initialTasks.map((task) => [task._id, { ...task }]),
  );

  const collectSpy = vi.fn(() => {
    throw new Error("deleteProject must not call .collect()");
  });

  const db = {
    get: vi.fn(async (id: string) => {
      const doc = projects.get(id) ?? tasks.get(id);
      return doc ? { ...doc } : null;
    }),
    query: vi.fn((table: string) => {
      const predicates: Array<(doc: Record<string, unknown>) => boolean> = [];

      const run = () => {
        const source =
          table === "tasks"
            ? Array.from(tasks.values())
            : table === "projects"
              ? Array.from(projects.values())
              : [];
        return source
          .filter((doc) =>
            predicates.every((p) =>
              p(doc as unknown as Record<string, unknown>),
            ),
          )
          .map((doc) => ({ ...doc }));
      };

      const builder: any = {
        withIndex: vi.fn(
          (
            _indexName: string,
            indexBuilder: (q: {
              eq: (fieldName: string, value: unknown) => unknown;
            }) => unknown,
          ) => {
            const checks: Array<{ fieldName: string; value: unknown }> = [];
            const indexQ = {
              eq: (fieldName: string, value: unknown) => {
                checks.push({ fieldName, value });
                return indexQ;
              },
            };
            indexBuilder(indexQ);
            predicates.push((doc) =>
              checks.every(({ fieldName, value }) => doc[fieldName] === value),
            );
            return builder;
          },
        ),
        filter: vi.fn(
          (
            predicateBuilder: (q: {
              field: (name: string) => string;
              eq: (
                fieldName: string,
                value: unknown,
              ) => (doc: Record<string, unknown>) => boolean;
            }) => (doc: Record<string, unknown>) => boolean,
          ) => {
            const predicate = predicateBuilder({
              field: (name: string) => name,
              eq: (fieldName: string, value: unknown) => (doc) =>
                doc[fieldName] === value,
            });
            predicates.push(predicate);
            return builder;
          },
        ),
        take: vi.fn(async (n: number) => run().slice(0, n)),
        collect: collectSpy,
      };

      return builder;
    }),
    delete: vi.fn(async (id: string) => {
      projects.delete(id);
      tasks.delete(id);
    }),
  };

  const scheduler = {
    runAfter: vi.fn(
      async (
        _delayMs: number,
        _fnRef: unknown,
        _args: Record<string, any>,
      ): Promise<void> => undefined,
    ),
  };

  return {
    ctx: {
      auth: {
        getUserIdentity: vi.fn(async () =>
          userId ? { subject: userId } : null,
        ),
      },
      db,
      scheduler,
    },
    projects,
    tasks,
    collectSpy,
  };
}

describe("Convex projects.deleteProject authorization and cascade ownership", () => {
  const ownerProject: StoredProject = {
    _id: "projects_owner_1",
    ownerUserId: "users_owner",
    name: "Owner Project",
    description: "Private project",
    color: "#6366f1",
    createdAt: 1000,
    updatedAt: 1000,
  };

  const ownerTask: StoredTask = {
    _id: "tasks_owner_1",
    projectId: ownerProject._id,
    ownerUserId: "users_owner",
    title: "Owner Task",
  };

  it("rejects unauthenticated callers without deleting the project or its tasks", async () => {
    const { ctx, projects, tasks } = createDeleteProjectCtx(
      [ownerProject],
      [ownerTask],
      null,
    );

    await expect(
      handlerOf(deleteProject)(ctx, { projectId: ownerProject._id }),
    ).rejects.toThrow("Not authenticated");

    expect(ctx.db.get).not.toHaveBeenCalled();
    expect(ctx.db.delete).not.toHaveBeenCalled();
    expect(projects.has(ownerProject._id)).toBe(true);
    expect(tasks.has(ownerTask._id)).toBe(true);
  });

  it("throws Not authorized for nonexistent projects without querying or deleting tasks", async () => {
    const { ctx, projects, tasks } = createDeleteProjectCtx(
      [ownerProject],
      [ownerTask],
      "users_owner",
    );

    await expect(
      handlerOf(deleteProject)(ctx, { projectId: "projects_missing" }),
    ).rejects.toThrow("Not authorized");

    expect(ctx.db.query).not.toHaveBeenCalled();
    expect(ctx.db.delete).not.toHaveBeenCalled();
    expect(projects.has(ownerProject._id)).toBe(true);
    expect(tasks.has(ownerTask._id)).toBe(true);
  });

  it("rejects authenticated non-owners without deleting the project or its tasks", async () => {
    const { ctx, projects, tasks } = createDeleteProjectCtx(
      [ownerProject],
      [ownerTask],
      "users_other_002",
    );

    await expect(
      handlerOf(deleteProject)(ctx, { projectId: ownerProject._id }),
    ).rejects.toThrow("Not authorized");

    expect(ctx.db.query).not.toHaveBeenCalled();
    expect(ctx.db.delete).not.toHaveBeenCalled();
    expect(projects.has(ownerProject._id)).toBe(true);
    expect(tasks.has(ownerTask._id)).toBe(true);
  });

  it("fails closed for legacy projects with missing (undefined) ownerUserId", async () => {
    const legacyProject: StoredProject = {
      ...ownerProject,
      _id: "proj_legacy_undefined_owner",
      ownerUserId: undefined,
    };
    const victimTask: StoredTask = {
      _id: "task_victim_undefined_owner",
      projectId: legacyProject._id,
      ownerUserId: "user_victim_001",
      title: "Victim Task",
    };

    const { ctx, projects, tasks } = createDeleteProjectCtx(
      [legacyProject],
      [victimTask],
      "user_other_002",
    );

    await expect(
      handlerOf(deleteProject)(ctx, { projectId: legacyProject._id }),
    ).rejects.toThrow("Not authorized");

    expect(ctx.db.query).not.toHaveBeenCalled();
    expect(ctx.db.delete).not.toHaveBeenCalled();
    expect(projects.has(legacyProject._id)).toBe(true);
    expect(tasks.has(victimTask._id)).toBe(true);
  });

  it("fails closed for legacy projects with empty string ownerUserId", async () => {
    const emptyOwnerProject: StoredProject = {
      ...ownerProject,
      _id: "proj_legacy_empty_owner",
      ownerUserId: "",
    };
    const victimTask: StoredTask = {
      _id: "task_victim_empty_owner",
      projectId: emptyOwnerProject._id,
      ownerUserId: "user_victim_001",
      title: "Victim Task",
    };

    const { ctx, projects, tasks } = createDeleteProjectCtx(
      [emptyOwnerProject],
      [victimTask],
      "user_other_002",
    );

    await expect(
      handlerOf(deleteProject)(ctx, { projectId: emptyOwnerProject._id }),
    ).rejects.toThrow("Not authorized");

    expect(ctx.db.query).not.toHaveBeenCalled();
    expect(ctx.db.delete).not.toHaveBeenCalled();
    expect(projects.has(emptyOwnerProject._id)).toBe(true);
    expect(tasks.has(victimTask._id)).toBe(true);
  });

  it("deletes only caller-owned tasks and preserves cross-tenant or ownerless tasks on cascade", async () => {
    const secondOwnerTask: StoredTask = {
      _id: "tasks_owner_2",
      projectId: ownerProject._id,
      ownerUserId: "users_owner",
      title: "Second Owner Task",
    };
    const foreignTask: StoredTask = {
      _id: "tasks_foreign_1",
      projectId: ownerProject._id,
      ownerUserId: "users_other_tenant",
      title: "Foreign Tenant Task",
    };
    const ownerlessTask: StoredTask = {
      _id: "tasks_ownerless_1",
      projectId: ownerProject._id,
      ownerUserId: undefined,
      title: "Ownerless Legacy Task",
    };
    const unrelatedProjectTask: StoredTask = {
      _id: "tasks_other_project_1",
      projectId: "projects_other_2",
      ownerUserId: "users_owner",
      title: "Task In Another Project",
    };

    const { ctx, projects, tasks } = createDeleteProjectCtx(
      [ownerProject],
      [
        ownerTask,
        secondOwnerTask,
        foreignTask,
        ownerlessTask,
        unrelatedProjectTask,
      ],
      "users_owner",
    );

    await handlerOf(deleteProject)(ctx, { projectId: ownerProject._id });

    expect(projects.has(ownerProject._id)).toBe(false);
    expect(tasks.has(ownerTask._id)).toBe(false);
    expect(tasks.has(secondOwnerTask._id)).toBe(false);
    expect(tasks.has(foreignTask._id)).toBe(true);
    expect(tasks.has(ownerlessTask._id)).toBe(true);
    expect(tasks.has(unrelatedProjectTask._id)).toBe(true);
  });

  it("allows the authenticated owner to delete a project with no tasks", async () => {
    const { ctx, projects } = createDeleteProjectCtx(
      [ownerProject],
      [],
      "users_owner",
    );

    await handlerOf(deleteProject)(ctx, { projectId: ownerProject._id });

    expect(projects.has(ownerProject._id)).toBe(false);
    expect(ctx.db.delete).toHaveBeenCalledTimes(1);
    expect(ctx.db.delete).toHaveBeenCalledWith(ownerProject._id);
    expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
  });

  it("deletes large projects in bounded parallel batches via deleteProjectTasksBatch, preserves foreign/ownerless tasks, and terminates cleanly without .collect()", async () => {
    const ownedCount = MUTATION_BATCH_SIZE * 2 + 25;
    const foreignCount = MUTATION_BATCH_SIZE + 5;
    const initialTasks: StoredTask[] = [];

    for (let i = 0; i < ownedCount; i++) {
      initialTasks.push({
        _id: `tasks_owned_${String(i)}`,
        projectId: ownerProject._id,
        ownerUserId: "users_owner",
        title: `Owned Task ${String(i)}`,
      });
    }
    for (let i = 0; i < foreignCount; i++) {
      initialTasks.push({
        _id: `tasks_foreign_${String(i)}`,
        projectId: ownerProject._id,
        ownerUserId: i % 2 === 0 ? "users_other_tenant" : undefined,
        title: `Foreign Or Ownerless Task ${String(i)}`,
      });
    }

    const { ctx, projects, tasks, collectSpy } = createDeleteProjectCtx(
      [ownerProject],
      initialTasks,
      "users_owner",
    );

    let inFlightDeletes = 0;
    let maxConcurrentDeletes = 0;
    const origDelete = ctx.db.delete;
    ctx.db.delete = vi.fn(async (id: string) => {
      inFlightDeletes += 1;
      maxConcurrentDeletes = Math.max(maxConcurrentDeletes, inFlightDeletes);
      await new Promise((resolve) => setTimeout(resolve, 0));
      try {
        await origDelete(id);
      } finally {
        inFlightDeletes -= 1;
      }
    });

    const scheduledQueue: Array<{ delayMs: number; args: Record<string, any> }> =
      [];
    ctx.scheduler.runAfter = vi.fn(
      async (delayMs: number, _fnRef: unknown, args: Record<string, any>) => {
        scheduledQueue.push({ delayMs, args });
      },
    );

    // First transaction deletes project + first batch of MUTATION_BATCH_SIZE owned tasks
    await handlerOf(deleteProject)(ctx, { projectId: ownerProject._id });
    expect(projects.has(ownerProject._id)).toBe(false);
    expect(scheduledQueue).toHaveLength(1);
    expect(scheduledQueue[0].delayMs).toBe(0);
    expect(scheduledQueue[0].args).toEqual({
      projectId: ownerProject._id,
      ownerUserId: "users_owner",
    });

    // Drain background batches via deleteProjectTasksBatch
    let backgroundBatches = 0;
    while (scheduledQueue.length > 0) {
      const next = scheduledQueue.shift();
      if (!next) break;
      expect(next.delayMs).toBe(0);
      backgroundBatches += 1;
      await handlerOf(deleteProjectTasksBatch)(ctx, next.args);
    }

    expect(collectSpy).not.toHaveBeenCalled();
    expect(backgroundBatches).toBe(2);
    expect(ctx.scheduler.runAfter).toHaveBeenCalledTimes(2);
    expect(maxConcurrentDeletes).toBeGreaterThan(1);

    // All owned tasks deleted, all foreign/ownerless tasks preserved
    const remainingOwned = Array.from(tasks.values()).filter(
      (t) => t.ownerUserId === "users_owner",
    );
    expect(remainingOwned).toHaveLength(0);
    expect(tasks.size).toBe(foreignCount);
  });

  it("deleteProjectTasksBatch fails closed and refuses to delete tasks if the project still exists", async () => {
    const { ctx, projects, tasks } = createDeleteProjectCtx(
      [ownerProject],
      [ownerTask],
      "users_owner",
    );

    await expect(
      handlerOf(deleteProjectTasksBatch)(ctx, {
        projectId: ownerProject._id,
        ownerUserId: "users_owner",
      }),
    ).rejects.toThrow("Cannot delete tasks for an existing project");

    expect(ctx.db.get).toHaveBeenCalledWith(ownerProject._id);
    expect(ctx.db.query).not.toHaveBeenCalled();
    expect(ctx.db.delete).not.toHaveBeenCalled();
    expect(ctx.scheduler.runAfter).not.toHaveBeenCalled();
    expect(projects.has(ownerProject._id)).toBe(true);
    expect(tasks.has(ownerTask._id)).toBe(true);
  });
});

describe("Convex projects tenant-scoped indexes and cross-tenant scan prevention", () => {
  interface IndexedProjectDoc {
    _id: string;
    _creationTime: number;
    ownerUserId: string;
    externalId?: string;
    name: string;
    description?: string;
    color?: string;
    createdAt: number;
    updatedAt: number;
  }

  function createIndexedProjectsCtx(
    initialProjects: IndexedProjectDoc[],
    userId: string | null,
  ) {
    let seq = initialProjects.length + 1;
    const projects = new Map<string, IndexedProjectDoc>(
      initialProjects.map((p) => [p._id, { ...p }]),
    );
    const queryAudits: Array<{
      table: string;
      usedIndex: string | null;
      indexChecks: Array<{ field: string; value: unknown }>;
      crossTenantDocsScanned: number;
    }> = [];

    const db = {
      get: vi.fn(async (id: string) => {
        const doc = projects.get(id);
        return doc ? { ...doc } : null;
      }),
      insert: vi.fn(async (_table: string, doc: Record<string, any>) => {
        const id = `projects_new_${String(seq++)}`;
        const record: IndexedProjectDoc = {
          ...(doc as Omit<IndexedProjectDoc, "_id" | "_creationTime">),
          _id: id,
          _creationTime: 10_000 + seq,
        };
        projects.set(id, record);
        return id;
      }),
      query: vi.fn((table: string) => {
        const audit = {
          table,
          usedIndex: null as string | null,
          indexChecks: [] as Array<{ field: string; value: unknown }>,
          crossTenantDocsScanned: 0,
        };
        queryAudits.push(audit);

        const filterPredicates: Array<(doc: IndexedProjectDoc) => boolean> = [];
        let desc = false;

        const run = () => {
          const allDocs = Array.from(projects.values());
          // Indexed lookup restricts candidate rows before scanning; full-table scan visits every row.
          const candidates =
            audit.usedIndex !== null
              ? allDocs.filter((doc) =>
                  audit.indexChecks.every(
                    ({ field, value }) =>
                      (doc as unknown as Record<string, unknown>)[field] ===
                      value,
                  ),
                )
              : allDocs;

          for (const doc of candidates) {
            if (userId !== null && doc.ownerUserId !== userId) {
              audit.crossTenantDocsScanned += 1;
            }
          }

          let rows = candidates.filter((doc) =>
            filterPredicates.every((p) => p(doc)),
          );
          if (desc) {
            rows = [...rows].sort((a, b) => b._creationTime - a._creationTime);
          }
          return rows.map((d) => ({ ...d }));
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
            const evalExpr = (doc: IndexedProjectDoc, expr: any): any => {
              if (expr && typeof expr === "object" && "__op" in expr) {
                if (expr.__op === "field") {
                  return (doc as unknown as Record<string, unknown>)[expr.name];
                }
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
          order: vi.fn((dir: "asc" | "desc") => {
            desc = dir === "desc";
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
      projects,
      queryAudits,
    };
  }

  function seedMultiTenantProjects(): IndexedProjectDoc[] {
    const docs: IndexedProjectDoc[] = [];
    for (let i = 1; i <= 5; i++) {
      docs.push({
        _id: `proj_other_${String(i)}`,
        _creationTime: 1000 + i,
        ownerUserId: "user_other_tenant",
        externalId: `ext-other-${String(i)}`,
        name: `Other Tenant Project ${String(i)}`,
        color: "#6366f1",
        createdAt: 1000 + i,
        updatedAt: 1000 + i,
      });
    }
    docs.push(
      {
        _id: "proj_victim_1",
        _creationTime: 2001,
        ownerUserId: "user_victim",
        externalId: "ext-victim-existing",
        name: "Victim Project Old",
        color: "#6366f1",
        createdAt: 2001,
        updatedAt: 2001,
      },
      {
        _id: "proj_victim_2",
        _creationTime: 2002,
        ownerUserId: "user_victim",
        name: "Victim Project New",
        color: "#10b981",
        createdAt: 2002,
        updatedAt: 2002,
      },
    );
    return docs;
  }

  it("listProjects uses by_owner index in desc order and scans 0 cross-tenant projects", async () => {
    const { ctx, queryAudits } = createIndexedProjectsCtx(
      seedMultiTenantProjects(),
      "user_victim",
    );

    const results = (await handlerOf(listProjects)(ctx, {})) as IndexedProjectDoc[];

    expect(results.map((p) => p._id)).toEqual(["proj_victim_2", "proj_victim_1"]);
    expect(queryAudits).toHaveLength(1);
    expect(queryAudits[0]).toEqual({
      table: "projects",
      usedIndex: "by_owner",
      indexChecks: [{ field: "ownerUserId", value: "user_victim" }],
      crossTenantDocsScanned: 0,
    });
  });

  it("migrateUserProject uses by_owner_externalId index, dedupes retries, and scans 0 cross-tenant projects", async () => {
    const { ctx, queryAudits } = createIndexedProjectsCtx(
      seedMultiTenantProjects(),
      "user_victim",
    );

    const dedupedId = await handlerOf(migrateUserProject)(ctx, {
      ownerUserId: "user_victim",
      externalId: "ext-victim-existing",
      name: "Duplicate Attempt",
      color: "#6366f1",
      createdAt: 3000,
      updatedAt: 3000,
    });
    expect(dedupedId).toBe("proj_victim_1");
    expect(ctx.db.insert).not.toHaveBeenCalled();

    const newId = await handlerOf(migrateUserProject)(ctx, {
      ownerUserId: "user_victim",
      externalId: "ext-proj-1",
      name: "Victim Migrated Project",
      color: "#6366f1",
      createdAt: 3001,
      updatedAt: 3001,
    });
    expect(newId).toMatch(/^projects_new_/);
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);

    expect(queryAudits).toHaveLength(2);
    expect(queryAudits[0]).toEqual({
      table: "projects",
      usedIndex: "by_owner_externalId",
      indexChecks: [
        { field: "ownerUserId", value: "user_victim" },
        { field: "externalId", value: "ext-victim-existing" },
      ],
      crossTenantDocsScanned: 0,
    });
    expect(queryAudits[1]).toEqual({
      table: "projects",
      usedIndex: "by_owner_externalId",
      indexChecks: [
        { field: "ownerUserId", value: "user_victim" },
        { field: "externalId", value: "ext-proj-1" },
      ],
      crossTenantDocsScanned: 0,
    });
  });
});

describe("Convex projects string length validation", () => {
  const baseProject: StoredProject = {
    _id: "projects_len_1",
    ownerUserId: "users_owner",
    name: "Valid Project",
    description: "Valid description",
    color: "#6366f1",
    createdAt: 1000,
    updatedAt: 1000,
  };

  function createValidationCtx() {
    const { ctx, store } = createProjectCtx([baseProject], "users_owner");
    const insert = vi.fn(async (_table: string, doc: Record<string, any>) => {
      const id = "projects_inserted_len";
      store.set(id, { ...doc, _id: id } as StoredProject);
      return id;
    });
    const query = vi.fn(() => ({
      withIndex: vi.fn(() => ({
        first: vi.fn(async () => null),
      })),
    }));
    return {
      ctx: {
        ...ctx,
        db: { ...ctx.db, insert, query },
      },
      store,
    };
  }

  it("enforces max length for name and description in createProject", async () => {
    const { ctx } = createValidationCtx();

    await expect(
      handlerOf(createProject)(ctx, {
        name: "a".repeat(MAX_PROJECT_NAME_LENGTH + 1),
      }),
    ).rejects.toThrow(/Project name must be/);

    await expect(
      handlerOf(createProject)(ctx, {
        name: "Valid",
        description: "d".repeat(MAX_PROJECT_DESCRIPTION_LENGTH + 1),
      }),
    ).rejects.toThrow(/Project description must be/);

    expect(ctx.db.insert).not.toHaveBeenCalled();

    const id = await handlerOf(createProject)(ctx, {
      name: "a".repeat(MAX_PROJECT_NAME_LENGTH),
      description: "d".repeat(MAX_PROJECT_DESCRIPTION_LENGTH),
    });
    expect(id).toBe("projects_inserted_len");
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });

  it("enforces max length for name and description in updateProject", async () => {
    const { ctx } = createValidationCtx();

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: baseProject._id,
        name: "a".repeat(MAX_PROJECT_NAME_LENGTH + 1),
      }),
    ).rejects.toThrow(/Project name must be/);

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: baseProject._id,
        description: "d".repeat(MAX_PROJECT_DESCRIPTION_LENGTH + 1),
      }),
    ).rejects.toThrow(/Project description must be/);

    expect(ctx.db.patch).not.toHaveBeenCalled();

    await handlerOf(updateProject)(ctx, {
      projectId: baseProject._id,
      name: "a".repeat(MAX_PROJECT_NAME_LENGTH),
      description: "d".repeat(MAX_PROJECT_DESCRIPTION_LENGTH),
    });
    expect(ctx.db.patch).toHaveBeenCalledTimes(1);
  });

  it("enforces max length for name, description, and externalId in migrateUserProject", async () => {
    const { ctx } = createValidationCtx();

    await expect(
      handlerOf(migrateUserProject)(ctx, {
        ownerUserId: "users_owner",
        externalId: "ext-long-name",
        name: "a".repeat(MAX_PROJECT_NAME_LENGTH + 1),
        createdAt: 1000,
        updatedAt: 1000,
      }),
    ).rejects.toThrow(/Project name must be/);

    await expect(
      handlerOf(migrateUserProject)(ctx, {
        ownerUserId: "users_owner",
        externalId: "ext-long-desc",
        name: "Valid",
        description: "d".repeat(MAX_PROJECT_DESCRIPTION_LENGTH + 1),
        createdAt: 1000,
        updatedAt: 1000,
      }),
    ).rejects.toThrow(/Project description must be/);

    await expect(
      handlerOf(migrateUserProject)(ctx, {
        ownerUserId: "users_owner",
        externalId: "e".repeat(MAX_EXTERNAL_ID_LENGTH + 1),
        name: "Valid",
        createdAt: 1000,
        updatedAt: 1000,
      }),
    ).rejects.toThrow(/External ID must be/);

    expect(ctx.db.query).not.toHaveBeenCalled();
    expect(ctx.db.insert).not.toHaveBeenCalled();

    const id = await handlerOf(migrateUserProject)(ctx, {
      ownerUserId: "users_owner",
      externalId: "e".repeat(MAX_EXTERNAL_ID_LENGTH),
      name: "a".repeat(MAX_PROJECT_NAME_LENGTH),
      description: "d".repeat(MAX_PROJECT_DESCRIPTION_LENGTH),
      createdAt: 1000,
      updatedAt: 1000,
    });
    expect(id).toBe("projects_inserted_len");
    expect(ctx.db.insert).toHaveBeenCalledTimes(1);
  });
});
