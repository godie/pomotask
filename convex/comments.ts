import { mutation, query } from "./_generated/server";
import type { Id } from "./_generated/dataModel";
import { v } from "convex/values";
import { isOwnedBy, requireAuthUserId } from "./lib/auth";
import {
  assertMaxLength,
  MAX_COMMENT_MESSAGE_LENGTH,
  MAX_COMMENT_TYPE_LENGTH,
} from "./lib/validation";

export const addComment = mutation({
  args: {
    taskId: v.id("tasks"),
    authorId: v.optional(v.string()),
    authorType: v.string(),
    type: v.string(),
    message: v.string(),
    parentCommentId: v.optional(v.id("taskComments")),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || !isOwnedBy(task.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    if (args.parentCommentId !== undefined) {
      const parentComment = await ctx.db.get(args.parentCommentId);
      if (!parentComment || parentComment.taskId !== args.taskId) {
        throw new Error("Not authorized");
      }
    }

    let resolvedAuthorId: string;
    if (args.authorType === "user") {
      resolvedAuthorId = userId;
    } else if (args.authorType === "agent") {
      if (!args.authorId) {
        throw new Error("Not authorized");
      }
      const normalizedAgentId: Id<"agents"> | null =
        typeof ctx.db.normalizeId === "function"
          ? ctx.db.normalizeId("agents", args.authorId)
          : (args.authorId as Id<"agents">);
      if (!normalizedAgentId) {
        throw new Error("Not authorized");
      }
      const agent = await ctx.db.get(normalizedAgentId);
      if (!agent || !isOwnedBy(agent.ownerUserId, userId)) {
        throw new Error("Not authorized");
      }
      resolvedAuthorId = String(agent._id);
    } else {
      throw new Error("Not authorized");
    }

    assertMaxLength(args.type, MAX_COMMENT_TYPE_LENGTH, "Comment type");
    assertMaxLength(args.message, MAX_COMMENT_MESSAGE_LENGTH, "Comment message");

    const commentId = await ctx.db.insert("taskComments", {
      taskId: args.taskId,
      authorId: resolvedAuthorId,
      authorType: args.authorType,
      type: args.type,
      message: args.message,
      parentCommentId: args.parentCommentId,
      createdAt: Date.now(),
    });

    return await ctx.db.get(commentId);
  },
});

export const listComments = query({
  args: {
    taskId: v.id("tasks"),
  },
  handler: async (ctx, args) => {
    const userId = await requireAuthUserId(ctx);
    const task = await ctx.db.get(args.taskId);
    if (!task || !isOwnedBy(task.ownerUserId, userId)) {
      throw new Error("Not authorized");
    }

    const comments = await ctx.db
      .query("taskComments")
      .withIndex("by_task", (q) => q.eq("taskId", args.taskId))
      .order("desc")
      .take(100);
    return comments;
  },
});