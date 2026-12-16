import { internalMutation, mutation, query } from "./_generated/server";
import type { Doc } from "./_generated/dataModel";
import { v } from "convex/values";
import { isOwnedBy, requireUserId } from "./lib/auth";

// ─── Agent-oriented mutations & queries (existing) ───

export const createTask = mutation({
  args: {
    projectId: v.id("projects"),
    ownerUserId: v.optional(v.id("users")),
    title: v.string(),
    description: v.optional(v.string()),
    type: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project || !isOwnedBy(project.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const taskId = await ctx.db.insert("tasks", {
      projectId: args.projectId,
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ownerUserId: userId as any,
      title: args.title,
      description: args.description,
      type: args.type,
      status: "pending",
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      createdBy: userId as any,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: Date.now(),
      baseBranch: project.baseBranch,
    });

    const slug = args.title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/(^-|-$)/g, "");

    const branchName = `${slug}-${taskId}`;

    await ctx.db.patch(taskId, { branchName });

    return taskId;
  },
});

export const claimTask = mutation({
  args: {
    agentId: v.id("agents"),
    type: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    if (args.type === "pomotask") {
      throw new Error("Not authorized");
    }

    const agent = await ctx.db.get(args.agentId);
    if (!agent || !isOwnedBy(agent.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const task = await ctx.db
      .query("tasks")
      .withIndex("by_status_type", (q) =>
        q.eq("status", "pending").eq("type", args.type),
      )
      .filter((q) =>
        q.and(
          q.eq(q.field("waitingForClarification"), false),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          q.eq(q.field("ownerUserId"), userId as any),
        ),
      )
      .first();

    if (!task) return null;

    await ctx.db.patch(task._id, {
      status: "in_progress",
      claimedBy: args.agentId,
      startedAt: Date.now(),
    });

    return await ctx.db.get(task._id);
  },
});

export const reportProgress = mutation({
  args: {
    taskId: v.id("tasks"),
    agentId: v.id("agents"),
    message: v.string(),
    level: v.union(v.literal("info"), v.literal("warn"), v.literal("error")),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const [task, agent] = await Promise.all([
      ctx.db.get(args.taskId),
      ctx.db.get(args.agentId),
    ]);
    if (
      !task ||
      !agent ||
      !isOwnedBy(task.ownerUserId, userId) ||
      !isOwnedBy(agent.ownerUserId, userId) ||
      task.claimedBy !== args.agentId
    ) {
      throw new Error("Not authorized");
    }

    const now = Date.now();
    await ctx.db.insert("taskLogs", {
      taskId: args.taskId,
      agentId: args.agentId,
      message: args.message,
      level: args.level,
      timestamp: now,
    });
    // Refresh the activity timestamp so the watchdog measures time since the
    // last progress report, not since the original claim.
    await ctx.db.patch(args.taskId, { startedAt: now });
  },
});

export const completeTask = mutation({
  args: {
    taskId: v.id("tasks"),
    agentId: v.id("agents"),
    prUrl: v.optional(v.string()),
    commitSha: v.optional(v.string()),
    resultType: v.optional(v.string()),
    resultPayload: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const [task, agent] = await Promise.all([
      ctx.db.get(args.taskId),
      ctx.db.get(args.agentId),
    ]);
    if (
      !task ||
      !agent ||
      !isOwnedBy(task.ownerUserId, userId) ||
      !isOwnedBy(agent.ownerUserId, userId) ||
      task.claimedBy !== args.agentId
    ) {
      throw new Error("Not authorized");
    }

    await ctx.db.patch(args.taskId, {
      status: "completed",
      endedAt: Date.now(),
      prUrl: args.prUrl,
      commitSha: args.commitSha,
      resultType: args.resultType,
      resultPayload: args.resultPayload,
    });

    await ctx.db.insert("taskLogs", {
      taskId: args.taskId,
      agentId: args.agentId,
      message: "Task completed successfully",
      level: "info",
      timestamp: Date.now(),
    });
  },
});

export const failTask = mutation({
  args: {
    taskId: v.id("tasks"),
    agentId: v.id("agents"),
    reason: v.string(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const [task, agent] = await Promise.all([
      ctx.db.get(args.taskId),
      ctx.db.get(args.agentId),
    ]);
    if (
      !task ||
      !agent ||
      !isOwnedBy(task.ownerUserId, userId) ||
      !isOwnedBy(agent.ownerUserId, userId) ||
      task.claimedBy !== args.agentId
    ) {
      throw new Error("Not authorized");
    }

    await ctx.db.insert("taskLogs", {
      taskId: args.taskId,
      agentId: args.agentId,
      message: args.reason,
      level: "error",
      timestamp: Date.now(),
    });

    const newRetryCount = task.retryCount + 1;
    const shouldFail = newRetryCount >= task.maxRetries;

    await ctx.db.patch(args.taskId, {
      status: shouldFail ? "failed" : "pending",
      retryCount: newRetryCount,
      claimedBy: undefined,
      startedAt: undefined,
    });
  },
});

export const listByProject = query({
  args: { projectId: v.id("projects") },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project || !isOwnedBy(project.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const tasks = await ctx.db
      .query("tasks")
      .filter((q) =>
        q.and(
          q.eq(q.field("projectId"), args.projectId),
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          q.eq(q.field("ownerUserId"), userId as any),
        ),
      )
      .take(100);
    return tasks;
  },
});

export const listByStatus = query({
  args: { status: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const tasks = await ctx.db
      .query("tasks")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId as any))
      .filter((q) => q.eq(q.field("status"), args.status))
      .take(100);
    return tasks;
  },
});

export const getTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || !isOwnedBy(task.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }
    return task;
  },
});

// ─── Pomotask mutations & queries ───

export const MAX_ESTIMATED_POMODOROS = 10;

export function assertValidEstimatedPomodoros(value: number): void {
  if (!Number.isInteger(value) || value < 1 || value > MAX_ESTIMATED_POMODOROS) {
    throw new Error(
      `estimatedPomodoros must be an integer between 1 and ${String(MAX_ESTIMATED_POMODOROS)}`,
    );
  }
}

export function canAccessTask(
  ownerUserId: string | undefined,
  userId: string,
): boolean {
  return isOwnedBy(ownerUserId, userId);
}

export function canAccessPomotaskTask(
  task: { type?: string; ownerUserId?: string } | null,
  userId: string,
): boolean {
  return (
    !!task && task.type === "pomotask" && canAccessTask(task.ownerUserId, userId)
  );
}

/**
 * Create a Pomodoro-style task with estimated/real pomodoro counts.
 * Maps to the existing tasks table using optional pomotask fields.
 */
export const createPomotaskTask = mutation({
  args: {
    projectId: v.id("projects"),
    ownerUserId: v.optional(v.id("users")),
    title: v.string(),
    estimatedPomodoros: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project) throw new Error("Project not found");
    if (!isOwnedBy(project.ownerUserId, userId))
      throw new Error("Not authorized");

    assertValidEstimatedPomodoros(args.estimatedPomodoros);

    const now = Date.now();
    return await ctx.db.insert("tasks", {
      projectId: args.projectId,
      // shortcut: ownerUserId arg kept for caller compat, ignored; upgrade: remove arg once callers drop it.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ownerUserId: userId as any,
      title: args.title,
      type: "pomotask",
      status: "pending",
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: now,
      estimatedPomodoros: args.estimatedPomodoros,
      realPomodoros: 0,
    });
  },
});

/** Update a pomotask task (name, estimatedPomodoros, status, etc.) */
export const updatePomotaskTask = mutation({
  args: {
    taskId: v.id("tasks"),
    title: v.optional(v.string()),
    estimatedPomodoros: v.optional(v.number()),
    realPomodoros: v.optional(v.number()),
    status: v.optional(v.string()),
    // null clears the field (reopening a completed task); omitted leaves it unchanged.
    completedAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error("Task not found");

    const userId = await requireUserId(ctx);
    if (!canAccessPomotaskTask(task, userId))
      throw new Error("Not authorized");

    const patch: Record<string, unknown> = {};
    if (args.title !== undefined) patch.title = args.title;
    if (args.estimatedPomodoros !== undefined) {
      assertValidEstimatedPomodoros(args.estimatedPomodoros);
      patch.estimatedPomodoros = args.estimatedPomodoros;
    }
    if (args.realPomodoros !== undefined) patch.realPomodoros = args.realPomodoros;
    if (args.status !== undefined) patch.status = args.status;
    if (args.completedAt !== undefined)
      patch.completedAt = args.completedAt ?? undefined;

    if (Object.keys(patch).length > 0) {
      await ctx.db.patch(args.taskId, patch);
    }

    return await ctx.db.get(args.taskId);
  },
});

/** Delete a pomotask task */
export const deletePomotaskTask = mutation({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error("Task not found");

    const userId = await requireUserId(ctx);
    if (!canAccessPomotaskTask(task, userId))
      throw new Error("Not authorized");

    await ctx.db.delete(args.taskId);
  },
});

/** Split a pomotask into subtasks (divided status) */
export const splitPomotaskTask = mutation({
  args: {
    taskId: v.id("tasks"),
    ownerUserId: v.optional(v.id("users")),
  },
  handler: async (ctx, args) => {
    const task = await ctx.db.get(args.taskId);
    if (!task) throw new Error("Task not found");

    const userId = await requireUserId(ctx);
    if (!canAccessPomotaskTask(task, userId))
      throw new Error("Not authorized");

    if (task.status === "divided") {
      throw new Error("Task has already been divided");
    }

    const total = task.estimatedPomodoros ?? 1;
    assertValidEstimatedPomodoros(total);
    if (total <= 1) throw new Error("Only tasks with estimatedPomodoros > 1 can be split");

    // Mark parent as divided (ownerUserId remains immutable)
    await ctx.db.patch(args.taskId, {
      status: "divided",
    });

    // Create subtasks
    const now = Date.now();
    const subtaskIds = [];
    for (let i = 0; i < total; i++) {
      const id = await ctx.db.insert("tasks", {
        projectId: task.projectId,
        ownerUserId: task.ownerUserId,
        title: `${task.title} (${i + 1}/${total})`,
        type: "pomotask",
        status: "pending",
        waitingForClarification: false,
        retryCount: 0,
        maxRetries: 3,
        createdAt: now,
        estimatedPomodoros: 1,
        realPomodoros: 0,
        parentTaskId: args.taskId,
      });
      subtaskIds.push(id);
    }

    return subtaskIds;
  },
});

/** List all pomotask tasks across all projects */
export const listAllPomotaskTasks = query({
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    return await ctx.db
      .query("tasks")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .withIndex("by_owner", (q) => q.eq("ownerUserId", identity.subject as any))
      .filter((q) => q.eq(q.field("type"), "pomotask"))
      .order("desc")
      .take(200);
  },
});

/** List pomotask tasks for a project (returns [] when projectId is empty/invalid) */
export const listPomotaskTasksByProject = query({
  args: { projectId: v.string() },
  handler: async (ctx, args) => {
    if (!args.projectId || args.projectId === "skip") return [];
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    // Compare against the stored projectId field (string-comparable IDs)
    return await ctx.db
      .query("tasks")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .withIndex("by_owner", (q) => q.eq("ownerUserId", identity.subject as any))
      .filter((q) =>
        q.and(
          q.eq(q.field("projectId"), args.projectId),
          q.eq(q.field("type"), "pomotask"),
        ),
      )
      .order("desc")
      .take(200);
  },
});

/** Get a single pomotask task (returns null when not found or taskId is invalid) */
export const getPomotaskTask = query({
  args: { taskId: v.string() },
  handler: async (ctx, args) => {
    if (!args.taskId || args.taskId === "skip") return null;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const task = await ctx.db.get(args.taskId as any);
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;
    if (
      !canAccessPomotaskTask(
        task as unknown as { type?: string; ownerUserId?: string } | null,
        identity.subject,
      )
    )
      return null;
    return task;
  },
});

/** Record a completed focus pomodoro: bump realPomodoros and store the session atomically. */
export const completePomotaskPomodoro = mutation({
  args: {
    taskId: v.optional(v.id("tasks")), // absent = free focus session
    startedAt: v.number(),
    durationSeconds: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const now = Date.now();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ownerUserId = userId as any;
    if (args.taskId !== undefined) {
      const task = await ctx.db.get(args.taskId);
      if (!task) throw new Error("Task not found");
      if (!canAccessPomotaskTask(task, userId))
        throw new Error("Not authorized");
      await ctx.db.patch(args.taskId, {
        realPomodoros: (task.realPomodoros ?? 0) + 1,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("sessions", {
      taskId: args.taskId,
      ownerUserId,
      startedAt: args.startedAt,
      completedAt: now,
      type: "focus",
      durationSeconds: args.durationSeconds,
    });
  },
});

/** Focus sessions for the authenticated user (stats), newest first. */
export const listFocusSessions = query({
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return [];
    const docs = await ctx.db
      .query("sessions")
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .withIndex("by_owner", (q) => q.eq("ownerUserId", identity.subject as any))
      .filter((q) => q.eq(q.field("type"), "focus"))
      .order("desc")
      .take(500);
    return docs;
  },
});

// ─── Migration mutations ───

/**
 * Idempotent internal backfill that populates missing `task.ownerUserId`
 * from each task's parent project (`project.ownerUserId`).
 * Rows whose parent project is missing or lacks `ownerUserId` are skipped
 * and returned in `skippedTaskIds`.
 */
export const backfillTaskOwners = internalMutation({
  args: {},
  handler: async (ctx) => {
    const ownerlessTasks = await ctx.db
      .query("tasks")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", undefined))
      .collect();

    const projectCache = new Map<string, Doc<"projects"> | null>();
    let updated = 0;
    const skippedTaskIds: string[] = [];

    for (const task of ownerlessTasks) {
      const projectKey = String(task.projectId);
      let project: Doc<"projects"> | null;
      if (projectCache.has(projectKey)) {
        project = projectCache.get(projectKey) ?? null;
      } else {
        project = await ctx.db.get(task.projectId);
        projectCache.set(projectKey, project);
      }

      if (!project || !project.ownerUserId) {
        skippedTaskIds.push(String(task._id));
        continue;
      }

      await ctx.db.patch(task._id, { ownerUserId: project.ownerUserId });
      updated += 1;
    }

    return {
      scanned: ownerlessTasks.length,
      updated,
      skipped: skippedTaskIds.length,
      skippedTaskIds,
    };
  },
});

/**
 * Insert a task during Dexie→Convex migration.
 * Accepts full task data including explicit projectId (the new Convex ID)
 * and ownerUserId so it works immediately after sign-up.
 */
export const migrateUserTask = mutation({
  args: {
    projectId: v.id("projects"),
    ownerUserId: v.id("users"),
    title: v.string(),
    estimatedPomodoros: v.number(),
    realPomodoros: v.number(),
    status: v.string(),
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity || identity.subject !== args.ownerUserId)
      throw new Error("Not authenticated");
    const project = await ctx.db.get(args.projectId);
    if (!project) throw new Error("Project not found");
    if (!isOwnedBy(project.ownerUserId, identity.subject))
      throw new Error("Not authorized");

    assertValidEstimatedPomodoros(args.estimatedPomodoros);

    if (args.externalId !== undefined) {
      const existing = await ctx.db
        .query("tasks")
        .filter((q) =>
          q.and(
            q.eq(q.field("ownerUserId"), args.ownerUserId),
            q.eq(q.field("externalId"), args.externalId),
          ),
        )
        .first();
      if (existing) return existing._id;
    }
    return await ctx.db.insert("tasks", {
      projectId: args.projectId,
      ownerUserId: args.ownerUserId,
      externalId: args.externalId,
      title: args.title,
      type: "pomotask",
      status: args.status,
      waitingForClarification: false,
      retryCount: 0,
      maxRetries: 3,
      createdAt: args.createdAt,
      estimatedPomodoros: args.estimatedPomodoros,
      realPomodoros: args.realPomodoros,
      completedAt: args.completedAt,
      updatedAt: args.updatedAt,
    });
  },
});
