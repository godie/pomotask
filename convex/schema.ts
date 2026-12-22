import { defineSchema, defineTable } from "convex/server";
import { authTables } from "@convex-dev/auth/server";
import { v } from "convex/values";

export default defineSchema({
  // No custom `users` table: Convex Auth owns it via authTables (name/email
  // optional, plus image/isAnonymous/...). A stricter override here broke
  // sign-up — Password creates users with only an email, Google with an
  // image the old validator rejected.
  ...authTables,

  projects: defineTable({
    ownerUserId: v.id("users"),
    externalId: v.optional(v.string()), // Dexie id during migration; dedupes retries
    name: v.string(),
    description: v.optional(v.string()),
    baseBranch: v.optional(v.string()),
    // Pomotask fields (optional for backward compatibility with agent system)
    color: v.optional(v.string()),
    createdAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_owner", ["ownerUserId"])
    .index("by_owner_externalId", ["ownerUserId", "externalId"]),

  agents: defineTable({
    ownerUserId: v.optional(v.id("users")),
    name: v.string(),
    type: v.string(),
    status: v.string(),
    capabilities: v.array(v.string()),
    lastSeenAt: v.number(),
  }),

  tasks: defineTable({
    // Optional: pomotask tasks can be standalone (no project).
    projectId: v.optional(v.id("projects")),
    ownerUserId: v.optional(v.id("users")),
    externalId: v.optional(v.string()), // Dexie id during migration; dedupes retries
    title: v.string(),
    description: v.optional(v.string()),
    type: v.string(),
    status: v.string(), // "pending", "in_progress", "completed", "failed" (agent) | "pending", "in_progress", "completed", "divided" (pomotask)
    createdBy: v.optional(v.id("users")),
    claimedBy: v.optional(v.id("agents")),
    parentTaskId: v.optional(v.id("tasks")),
    branchName: v.optional(v.string()),
    baseBranch: v.optional(v.string()),
    prUrl: v.optional(v.string()),
    commitSha: v.optional(v.string()),
    resultType: v.optional(v.string()),
    resultPayload: v.optional(v.string()),
    waitingForClarification: v.boolean(),
    retryCount: v.number(),
    maxRetries: v.number(),
    createdAt: v.number(),
    startedAt: v.optional(v.number()),
    endedAt: v.optional(v.number()),
    // Pomotask fields (optional for backward compatibility with agent system)
    estimatedPomodoros: v.optional(v.number()),
    realPomodoros: v.optional(v.number()),
    completedAt: v.optional(v.number()),
    updatedAt: v.optional(v.number()),
  })
    .index("by_status_type", ["status", "type"])
    .index("by_owner", ["ownerUserId"])
    .index("by_owner_project", ["ownerUserId", "projectId"])
    .index("by_owner_externalId", ["ownerUserId", "externalId"])
    .index("by_owner_status_type", ["ownerUserId", "status", "type"])
    .index("by_owner_claimedBy", ["ownerUserId", "claimedBy"]),

  sessions: defineTable({
    taskId: v.optional(v.id("tasks")), // optional: free focus sessions have no task
    ownerUserId: v.optional(v.id("users")),
    startedAt: v.number(),
    completedAt: v.optional(v.number()),
    type: v.union(v.literal("focus"), v.literal("short_break"), v.literal("long_break")),
    durationSeconds: v.number(),
  })
    .index("by_task", ["taskId"])
    .index("by_owner", ["ownerUserId"]),

  taskLogs: defineTable({
    taskId: v.id("tasks"),
    agentId: v.id("agents"),
    timestamp: v.number(),
    level: v.string(), // "info", "warn", "error", etc.
    message: v.string(),
  }).index("by_task", ["taskId"]),

  taskComments: defineTable({
    taskId: v.id("tasks"),
    authorId: v.string(), // Can be user ID or agent ID, so v.string() or we could use v.union but v.string() is fine for now as it's mixed
    authorType: v.string(), // "user" or "agent"
    type: v.string(),
    message: v.string(),
    parentCommentId: v.optional(v.id("taskComments")),
    resolvedAt: v.optional(v.number()),
    createdAt: v.number(),
  }).index("by_task", ["taskId"]),
});
