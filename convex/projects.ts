import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { isOwnedBy } from "./lib/auth";

const DEFAULT_PROJECT_COLOR = "#6366f1";
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function validateProjectColor(color: string | undefined): string {
  if (color === undefined) return DEFAULT_PROJECT_COLOR;
  if (!HEX_COLOR_RE.test(color)) {
    throw new Error(
      "Invalid project color: expected 6-digit hex color (e.g. #6366f1)",
    );
  }
  return color;
}

/** List all projects owned by the authenticated user */
export const listProjects = query({
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    return await ctx.db
      .query("projects")
      .filter((q) => q.eq(q.field("ownerUserId"), identity.subject))
      .order("desc")
      .take(200);
  },
});

/** Get a single project by ID (returns null when unauthenticated, invalid, or not owned) */
export const getProject = query({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    if (!args.projectId || args.projectId === "skip") return null;

    const projectId = ctx.db.normalizeId("projects", args.projectId);
    if (!projectId) return null;

    const project = await ctx.db.get(projectId);
    if (!project || !isOwnedBy(project.ownerUserId, identity.subject)) {
      return null;
    }

    return project;
  },
});

/** Create a new Pomodoro project */
export const createProject = mutation({
  args: {
    name: v.string(),
    description: v.optional(v.string()),
    color: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");

    const color = validateProjectColor(args.color);
    const now = Date.now();
    return await ctx.db.insert("projects", {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ownerUserId: identity.subject as any,
      name: args.name,
      description: args.description,
      color,
      createdAt: now,
      updatedAt: now,
    });
  },
});

/** Update a project (name, color, description) */
export const updateProject = mutation({
  args: {
    projectId: v.id("projects"),
    name: v.optional(v.string()),
    description: v.optional(v.string()),
    color: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");

    const project = await ctx.db.get(args.projectId);
    if (!project) throw new Error("Project not found");

    if (
      !project.ownerUserId ||
      String(project.ownerUserId) !== String(identity.subject)
    ) {
      throw new Error("Not authorized");
    }

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.name !== undefined) patch.name = args.name;
    if (args.description !== undefined) patch.description = args.description;
    if (args.color !== undefined) {
      patch.color = validateProjectColor(args.color);
    }

    await ctx.db.patch(args.projectId, patch);
    return await ctx.db.get(args.projectId);
  },
});

/** Delete a project */
export const deleteProject = mutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("Not authenticated");
    const project = await ctx.db.get(args.projectId);
    if (!project) throw new Error("Project not found");
    if (!isOwnedBy(project.ownerUserId, identity.subject)) {
      throw new Error("Not authorized");
    }
    const tasks = await ctx.db
      .query("tasks")
      .filter((q) => q.eq(q.field("projectId"), args.projectId))
      .collect();
    for (const task of tasks) {
      if (isOwnedBy(task.ownerUserId, identity.subject)) {
        await ctx.db.delete(task._id);
      }
    }
    await ctx.db.delete(args.projectId);
  },
});

// ─── Migration mutations ───

/**
 * Insert a project during Dexie→Convex migration.
 * Accepts explicit ownerUserId so it works immediately after sign-up
 * (does not rely on ctx.auth identity).
 */
export const migrateUserProject = mutation({
  args: {
    ownerUserId: v.id("users"),
    externalId: v.optional(v.string()),
    name: v.string(),
    description: v.optional(v.string()),
    color: v.optional(v.string()),
    createdAt: v.number(),
    updatedAt: v.number(),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || identity.subject !== args.ownerUserId)
      throw new Error("Not authenticated");
    const color = validateProjectColor(args.color);
    if (args.externalId !== undefined) {
      const existing = await ctx.db
        .query("projects")
        .filter((q) =>
          q.and(
            q.eq(q.field("ownerUserId"), args.ownerUserId),
            q.eq(q.field("externalId"), args.externalId),
          ),
        )
        .first();
      if (existing) return existing._id;
    }
    return await ctx.db.insert("projects", {
      ownerUserId: args.ownerUserId,
      externalId: args.externalId,
      name: args.name,
      description: args.description,
      color,
      createdAt: args.createdAt,
      updatedAt: args.updatedAt,
    });
  },
});
