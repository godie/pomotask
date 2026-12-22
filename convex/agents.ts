import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { isOwnedBy, requireAuthUserId } from "./lib/auth";

export const registerAgent = mutation({
  args: {
    name: v.string(),
    type: v.string(),
    capabilities: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const agentId = await ctx.db.insert("agents", {
      ownerUserId: userId,
      name: args.name,
      type: args.type,
      status: "active",
      capabilities: args.capabilities,
      lastSeenAt: Date.now(),
    });

    return await ctx.db.get(agentId);
  },
});

export const heartbeatAgent = mutation({
  args: {
    agentId: v.id("agents"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const agent = await ctx.db.get(args.agentId);
    if (!agent || !isOwnedBy(agent.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const now = Date.now();
    await ctx.db.patch(args.agentId, {
      lastSeenAt: now,
      status: "active",
    });

    return { agentId: args.agentId, status: "alive", lastSeenAt: now };
  },
});

export const MAX_AGENT_STATUS_TASKS = 500;

/**
 * Returns status metadata and bounded task counts for an owned agent.
 *
 * `tasksClaimed` and `tasksCompleted` are computed from a single indexed query
 * capped at `MAX_AGENT_STATUS_TASKS` documents to keep per-call reads bounded.
 */
export const getAgentStatus = query({
  args: {
    agentId: v.id("agents"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const agent = await ctx.db.get(args.agentId);
    if (!agent || !isOwnedBy(agent.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const claimedTasks = await ctx.db
      .query("tasks")
      .withIndex("by_owner_claimedBy", (q) =>
        q.eq("ownerUserId", userId).eq("claimedBy", args.agentId),
      )
      .take(MAX_AGENT_STATUS_TASKS);

    const tasksClaimed = claimedTasks.length;
    const tasksCompleted = claimedTasks.filter(
      (task) => task.status === "completed",
    ).length;

    return {
      agentId: args.agentId,
      name: agent.name,
      type: agent.type,
      status: agent.status,
      capabilities: agent.capabilities,
      lastSeenAt: agent.lastSeenAt,
      tasksClaimed,
      tasksCompleted,
    };
  },
});