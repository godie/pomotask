import { mutation, query } from "./_generated/server";
import { v } from "convex/values";
import { isOwnedBy, requireUserId } from "./lib/auth";

export const registerAgent = mutation({
  args: {
    name: v.string(),
    type: v.string(),
    capabilities: v.array(v.string()),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const agentId = await ctx.db.insert("agents", {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      ownerUserId: userId as any,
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
    const userId = await requireUserId(ctx);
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

export const getAgentStatus = query({
  args: {
    agentId: v.id("agents"),
  },
  handler: async (ctx, args) => {
    const userId = await requireUserId(ctx);
    const agent = await ctx.db.get(args.agentId);
    if (!agent || !isOwnedBy(agent.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const tasksClaimed = (
      await ctx.db
        .query("tasks")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .withIndex("by_owner", (q) => q.eq("ownerUserId", userId as any))
        .filter((q) => q.eq(q.field("claimedBy"), args.agentId))
        .collect()
    ).length;

    const tasksCompleted = (
      await ctx.db
        .query("tasks")
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        .withIndex("by_owner", (q) => q.eq("ownerUserId", userId as any))
        .filter((q) =>
          q.and(
            q.eq(q.field("claimedBy"), args.agentId),
            q.eq(q.field("status"), "completed"),
          ),
        )
        .collect()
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