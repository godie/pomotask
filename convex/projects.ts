import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import {
  getOptionalAuthUserId,
  isOwnedBy,
  requireAuthUserId,
} from "./lib/auth";
import { MUTATION_BATCH_SIZE } from "./lib/batch";
import {
  assertMaxLength,
  MAX_PROJECT_DESCRIPTION_LENGTH,
  MAX_PROJECT_NAME_LENGTH,
} from "./lib/validation";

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
    const userId = await getOptionalAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("projects")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
      .order("desc")
      .take(200);
  },
});

/** Get a single project by ID (returns null when unauthenticated, invalid, or not owned) */
export const getProject = query({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    const userId = await getOptionalAuthUserId(ctx);
    if (!userId) return null;
    if (!args.projectId || args.projectId === "skip") return null;

    const projectId = ctx.db.normalizeId("projects", args.projectId);
    if (!projectId) return null;

    const project = await ctx.db.get(projectId);
    if (!project || !isOwnedBy(project.ownerUserId, userId)) {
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
    const userId = await requireAuthUserId(ctx);

    assertMaxLength(args.name, MAX_PROJECT_NAME_LENGTH, "Project name");
    assertMaxLength(
      args.description,
      MAX_PROJECT_DESCRIPTION_LENGTH,
      "Project description",
    );
    const color = validateProjectColor(args.color);
    const now = Date.now();
    return await ctx.db.insert("projects", {
      ownerUserId: userId,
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
    const userId = await requireAuthUserId(ctx);

    const project = await ctx.db.get(args.projectId);
    if (!project) throw new Error("Project not found");

    if (!isOwnedBy(project.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const patch: Record<string, unknown> = { updatedAt: Date.now() };
    if (args.name !== undefined) {
      assertMaxLength(args.name, MAX_PROJECT_NAME_LENGTH, "Project name");
      patch.name = args.name;
    }
    if (args.description !== undefined) {
      assertMaxLength(
        args.description,
        MAX_PROJECT_DESCRIPTION_LENGTH,
        "Project description",
      );
      patch.description = args.description;
    }
    if (args.color !== undefined) {
      patch.color = validateProjectColor(args.color);
    }

    await ctx.db.patch(args.projectId, patch);
    return await ctx.db.get(args.projectId);
  },
});

/** Delete a project and its first batch of owned tasks, scheduling cleanup for remaining tasks */
export const deleteProject = mutation({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project) throw new Error("Project not found");
    if (!isOwnedBy(project.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
      .filter((q) => q.eq(q.field("projectId"), args.projectId))
      .take(MUTATION_BATCH_SIZE);

    const ownedTasks = tasks.filter((task) =>
      isOwnedBy(task.ownerUserId, userId),
    );

    await Promise.all([
      ...ownedTasks.map((task) => ctx.db.delete(task._id)),
      ctx.db.delete(args.projectId),
    ]);

    if (tasks.length === MUTATION_BATCH_SIZE) {
      await ctx.scheduler.runAfter(
        0,
        internal.projects.deleteProjectTasksBatch,
        {
          projectId: args.projectId,
          ownerUserId: userId,
        },
      );
    }
  },
});

/** Delete subsequent batches of owned tasks for a deleted project */
export const deleteProjectTasksBatch = internalMutation({
  args: {
    projectId: v.id("projects"),
    ownerUserId: v.id("users"),
  },
  handler: async (ctx, args) => {
    // Fail closed: refuse to delete tasks if the project document still exists.
    const existingProject = await ctx.db.get(args.projectId);
    if (existingProject) {
      throw new Error("Cannot delete tasks for an existing project");
    }

    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", args.ownerUserId))
      .filter((q) => q.eq(q.field("projectId"), args.projectId))
      .take(MUTATION_BATCH_SIZE);

    const ownedTasks = tasks.filter((task) =>
      isOwnedBy(task.ownerUserId, args.ownerUserId),
    );

    await Promise.all(ownedTasks.map((task) => ctx.db.delete(task._id)));

    if (tasks.length === MUTATION_BATCH_SIZE) {
      await ctx.scheduler.runAfter(
        0,
        internal.projects.deleteProjectTasksBatch,
        {
          projectId: args.projectId,
          ownerUserId: args.ownerUserId,
        },
      );
    }
  },
});

// ─── Migration mutations ───

/**
 * Insert a project during Dexie→Convex migration.
 * Verifies the explicit ownerUserId matches the authenticated user.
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
    const userId = await requireAuthUserId(ctx);
    if (userId !== args.ownerUserId) throw new Error("Not authenticated");
    assertMaxLength(args.name, MAX_PROJECT_NAME_LENGTH, "Project name");
    assertMaxLength(
      args.description,
      MAX_PROJECT_DESCRIPTION_LENGTH,
      "Project description",
    );
    const color = validateProjectColor(args.color);
    if (args.externalId !== undefined) {
      const existing = await ctx.db
        .query("projects")
        .withIndex("by_owner_externalId", (q) =>
          q
            .eq("ownerUserId", args.ownerUserId)
            .eq("externalId", args.externalId),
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
