import { internalMutation, mutation, query } from "./_generated/server";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { v } from "convex/values";
import {
  getOptionalAuthUserId,
  isOwnedBy,
  requireAuthUserId,
  requireOwnedRecord,
} from "./lib/auth";
import { MUTATION_BATCH_SIZE } from "./lib/batch";
import {
  assertMaxLength,
  assertValidPomotaskStatus,
  MAX_EXTERNAL_ID_LENGTH,
  MAX_TASK_COMMIT_SHA_LENGTH,
  MAX_TASK_DESCRIPTION_LENGTH,
  MAX_TASK_FAIL_REASON_LENGTH,
  MAX_TASK_LOG_MESSAGE_LENGTH,
  MAX_TASK_PR_URL_LENGTH,
  MAX_TASK_RESULT_PAYLOAD_LENGTH,
  MAX_TASK_RESULT_TYPE_LENGTH,
  MAX_TASK_TITLE_LENGTH,
  MAX_TASK_TYPE_LENGTH,
} from "./lib/validation";

const pomotaskStatusValidator = v.union(
  v.literal("pending"),
  v.literal("in_progress"),
  v.literal("completed"),
  v.literal("divided"),
);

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
    const userId = await requireAuthUserId(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project || !isOwnedBy(project.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    assertMaxLength(args.title, MAX_TASK_TITLE_LENGTH, "Task title");
    assertMaxLength(
      args.description,
      MAX_TASK_DESCRIPTION_LENGTH,
      "Task description",
    );
    assertMaxLength(args.type, MAX_TASK_TYPE_LENGTH, "Task type");

    const taskId = await ctx.db.insert("tasks", {
      projectId: args.projectId,
      ownerUserId: userId,
      title: args.title,
      description: args.description,
      type: args.type,
      status: "pending",
      createdBy: userId,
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
    const userId = await requireAuthUserId(ctx);
    if (args.type === "pomotask") {
      throw new Error("Not authorized");
    }

    const agent = await ctx.db.get(args.agentId);
    if (!agent || !isOwnedBy(agent.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const task = await ctx.db
      .query("tasks")
      .withIndex("by_owner_status_type", (q) =>
        q
          .eq("ownerUserId", userId)
          .eq("status", "pending")
          .eq("type", args.type),
      )
      .filter((q) => q.eq(q.field("waitingForClarification"), false))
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
    const userId = await requireAuthUserId(ctx);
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

    assertMaxLength(
      args.message,
      MAX_TASK_LOG_MESSAGE_LENGTH,
      "Progress message",
    );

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
    const userId = await requireAuthUserId(ctx);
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

    assertMaxLength(args.prUrl, MAX_TASK_PR_URL_LENGTH, "PR URL");
    assertMaxLength(args.commitSha, MAX_TASK_COMMIT_SHA_LENGTH, "Commit SHA");
    assertMaxLength(
      args.resultType,
      MAX_TASK_RESULT_TYPE_LENGTH,
      "Result type",
    );
    assertMaxLength(
      args.resultPayload,
      MAX_TASK_RESULT_PAYLOAD_LENGTH,
      "Result payload",
    );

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
    const userId = await requireAuthUserId(ctx);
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

    assertMaxLength(
      args.reason,
      MAX_TASK_FAIL_REASON_LENGTH,
      "Failure reason",
    );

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
    const userId = await requireAuthUserId(ctx);
    const project = await ctx.db.get(args.projectId);
    if (!project || !isOwnedBy(project.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_owner_project", (q) =>
        q.eq("ownerUserId", userId).eq("projectId", args.projectId),
      )
      .take(100);
    return tasks;
  },
});

export const listByStatus = query({
  args: { status: v.string() },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const tasks = await ctx.db
      .query("tasks")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
      .filter((q) => q.eq(q.field("status"), args.status))
      .take(100);
    return tasks;
  },
});

export const getTask = query({
  args: { taskId: v.id("tasks") },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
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
    // Absent = standalone task (no project).
    projectId: v.optional(v.id("projects")),
    ownerUserId: v.optional(v.id("users")),
    title: v.string(),
    estimatedPomodoros: v.number(),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    let projectId: Id<"projects"> | undefined;
    if (args.projectId !== undefined) {
      requireOwnedRecord(await ctx.db.get(args.projectId), userId);
      projectId = args.projectId;
    }

    assertMaxLength(args.title, MAX_TASK_TITLE_LENGTH, "Task title");
    assertValidEstimatedPomodoros(args.estimatedPomodoros);

    const now = Date.now();
    return await ctx.db.insert("tasks", {
      ...(projectId !== undefined ? { projectId } : {}),
      // shortcut: ownerUserId arg kept for caller compat, ignored; upgrade: remove arg once callers drop it.
      ownerUserId: userId,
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
    status: v.optional(pomotaskStatusValidator),
    // null clears the field (reopening a completed task); omitted leaves it unchanged.
    completedAt: v.optional(v.union(v.number(), v.null())),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || !canAccessPomotaskTask(task, userId)) {
      throw new Error("Not authorized");
    }

    const patch: Record<string, unknown> = {};
    if (args.title !== undefined) {
      assertMaxLength(args.title, MAX_TASK_TITLE_LENGTH, "Task title");
      patch.title = args.title;
    }
    if (args.estimatedPomodoros !== undefined) {
      assertValidEstimatedPomodoros(args.estimatedPomodoros);
      patch.estimatedPomodoros = args.estimatedPomodoros;
    }
    if (args.realPomodoros !== undefined) patch.realPomodoros = args.realPomodoros;
    if (args.status !== undefined) {
      assertValidPomotaskStatus(args.status, "Task status");
      patch.status = args.status;
    }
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
    const userId = await requireAuthUserId(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || !canAccessPomotaskTask(task, userId)) {
      throw new Error("Not authorized");
    }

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
    const userId = await requireAuthUserId(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || !canAccessPomotaskTask(task, userId)) {
      throw new Error("Not authorized");
    }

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

    // Create two subtasks using the same split rule as src/lib/pomodoro.ts:
    // Part 1 gets ceil(total / 2), Part 2 gets the remainder.
    const now = Date.now();
    const part1Estimate = Math.ceil(total / 2);
    const parts = [
      {
        title: `${task.title} (Part 1)`,
        estimatedPomodoros: part1Estimate,
      },
      {
        title: `${task.title} (Part 2)`,
        estimatedPomodoros: total - part1Estimate,
      },
    ];
    const subtaskIds: Id<"tasks">[] = [];
    for (const part of parts) {
      const id = await ctx.db.insert("tasks", {
        ...(task.projectId !== undefined ? { projectId: task.projectId } : {}),
        ownerUserId: task.ownerUserId,
        title: part.title,
        type: "pomotask",
        status: "pending",
        waitingForClarification: false,
        retryCount: 0,
        maxRetries: 3,
        createdAt: now,
        estimatedPomodoros: part.estimatedPomodoros,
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
    const userId = await getOptionalAuthUserId(ctx);
    if (!userId) return [];
    return await ctx.db
      .query("tasks")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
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
    const userId = await getOptionalAuthUserId(ctx);
    if (!userId) return [];
    // Compare against the stored projectId field (string-comparable IDs)
    return await ctx.db
      .query("tasks")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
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
    const userId = await getOptionalAuthUserId(ctx);
    if (!userId) return null;
    if (!args.taskId || args.taskId === "skip") return null;

    const taskId = ctx.db.normalizeId("tasks", args.taskId);
    if (!taskId) return null;

    const task = await ctx.db.get(taskId);
    if (!canAccessPomotaskTask(task, userId)) return null;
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
    const userId = await requireAuthUserId(ctx);
    const now = Date.now();
    if (args.taskId !== undefined) {
      const task = await ctx.db.get(args.taskId);
      if (!task || !canAccessPomotaskTask(task, userId)) {
        throw new Error("Not authorized");
      }
      await ctx.db.patch(args.taskId, {
        realPomodoros: (task.realPomodoros ?? 0) + 1,
        updatedAt: now,
      });
    }
    return await ctx.db.insert("sessions", {
      taskId: args.taskId,
      ownerUserId: userId,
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
    const userId = await getOptionalAuthUserId(ctx);
    if (!userId) return [];
    const docs = await ctx.db
      .query("sessions")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", userId))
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
 * Processes at most `MUTATION_BATCH_SIZE` ownerless tasks per invocation and
 * automatically schedules continuation batches via `ctx.scheduler.runAfter`
 * when more rows remain.
 *
 * Rows whose parent project is missing or lacks `ownerUserId` are skipped
 * and returned in `skippedTaskIds`.
 *
 * Note: The returned `{ scanned, updated, skipped, skippedTaskIds }` values
 * reflect this page/batch only, not cumulative totals across any scheduled
 * continuation batches.
 */
export const backfillTaskOwners = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const { page, isDone, continueCursor } = await ctx.db
      .query("tasks")
      .withIndex("by_owner", (q) => q.eq("ownerUserId", undefined))
      .paginate({ numItems: MUTATION_BATCH_SIZE, cursor: args.cursor ?? null });

    const distinctProjectIds = new Map<string, Id<"projects">>();
    for (const task of page) {
      if (task.projectId === undefined) continue;
      const projectKey = String(task.projectId);
      if (!distinctProjectIds.has(projectKey)) {
        distinctProjectIds.set(projectKey, task.projectId);
      }
    }

    const projectEntries = await Promise.all(
      Array.from(distinctProjectIds.entries()).map(
        async ([projectKey, projectId]) => {
          const project = await ctx.db.get(projectId);
          return [projectKey, project] as const;
        },
      ),
    );
    const projectCache = new Map<string, Doc<"projects"> | null>(
      projectEntries,
    );

    const skippedTaskIds: string[] = [];
    const patches: Array<{ taskId: Id<"tasks">; ownerUserId: Id<"users"> }> =
      [];

    for (const task of page) {
      const project =
        task.projectId !== undefined
          ? (projectCache.get(String(task.projectId)) ?? null)
          : null;

      if (!project || !project.ownerUserId) {
        skippedTaskIds.push(String(task._id));
        continue;
      }

      patches.push({ taskId: task._id, ownerUserId: project.ownerUserId });
    }

    await Promise.all(
      patches.map(({ taskId, ownerUserId }) =>
        ctx.db.patch(taskId, { ownerUserId }),
      ),
    );

    if (!isDone) {
      await ctx.scheduler.runAfter(0, internal.tasks.backfillTaskOwners, {
        cursor: continueCursor,
      });
    }

    return {
      scanned: page.length,
      updated: patches.length,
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
    projectId: v.optional(v.id("projects")),
    ownerUserId: v.id("users"),
    title: v.string(),
    estimatedPomodoros: v.number(),
    realPomodoros: v.number(),
    status: pomotaskStatusValidator,
    createdAt: v.number(),
    updatedAt: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    externalId: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    if (userId !== args.ownerUserId) throw new Error("Not authenticated");
    let projectId: Id<"projects"> | undefined;
    if (args.projectId !== undefined) {
      requireOwnedRecord(await ctx.db.get(args.projectId), userId);
      projectId = args.projectId;
    }

    assertMaxLength(args.title, MAX_TASK_TITLE_LENGTH, "Task title");
    assertValidEstimatedPomodoros(args.estimatedPomodoros);
    assertValidPomotaskStatus(args.status, "Task status");
    assertMaxLength(args.externalId, MAX_EXTERNAL_ID_LENGTH, "External ID");

    if (args.externalId !== undefined) {
      const existing = await ctx.db
        .query("tasks")
        .withIndex("by_owner_externalId", (q) =>
          q
            .eq("ownerUserId", args.ownerUserId)
            .eq("externalId", args.externalId),
        )
        .first();
      if (existing) return existing._id;
    }
    return await ctx.db.insert("tasks", {
      ...(projectId !== undefined ? { projectId } : {}),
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
