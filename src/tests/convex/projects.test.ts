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

import { updateProject } from "../../../convex/projects";

type Handler = (ctx: any, args: Record<string, any>) => Promise<any>;
const handlerOf = (fn: unknown) => (fn as { handler: Handler }).handler;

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
          userId ? { subject: userId } : null,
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

  it("throws Project not found when an authenticated user targets a nonexistent project", async () => {
    const { ctx } = createProjectCtx([victimProject], "users_owner");

    await expect(
      handlerOf(updateProject)(ctx, {
        projectId: "projects_nonexistent",
        name: "Updated",
      }),
    ).rejects.toThrow("Project not found");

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
