import { internalMutation } from "./_generated/server";
import { internal } from "./_generated/api";
import { v } from "convex/values";
import {
  MUTATION_BATCH_SIZE,
  WATCHDOG_CONTINUATION_DELAY_MS,
} from "./lib/batch";

export const resetStuckTasks = internalMutation({
  args: {
    cursor: v.optional(v.union(v.string(), v.null())),
  },
  handler: async (ctx, args) => {
    const STUCK_THRESHOLD_MS = 30 * 60 * 1000; // 30 minutes
    const now = Date.now();

    const { page, isDone, continueCursor } = await ctx.db
      .query("tasks")
      .withIndex("by_status_type", (q) => q.eq("status", "in_progress"))
      .paginate({ numItems: MUTATION_BATCH_SIZE, cursor: args.cursor ?? null });

    const writePromises: Array<Promise<unknown>> = [];

    for (const task of page) {
      // Excluir tareas que esperan clarificación
      if (task.waitingForClarification) continue;

      // Sin agente dueño no hay nadie a quien atribuir el log (agentId es
      // requerido): saltear en vez de tumbar todo el cron con un insert inválido.
      if (!task.claimedBy) continue;

      // Verificar si la tarea está estancada basándose en startedAt
      if (task.startedAt && now - task.startedAt > STUCK_THRESHOLD_MS) {
        const newRetryCount = task.retryCount + 1;
        const shouldFail = newRetryCount >= task.maxRetries;

        if (shouldFail) {
          writePromises.push(
            ctx.db.patch(task._id, {
              status: "failed",
              retryCount: newRetryCount,
              endedAt: now,
            }),
            ctx.db.insert("taskLogs", {
              taskId: task._id,
              agentId: task.claimedBy,
              message: `Task marked as failed due to timeout (stuck for > 30 min). Retries: ${String(newRetryCount)}/${String(task.maxRetries)}`,
              level: "error",
              timestamp: now,
            }),
          );
        } else {
          writePromises.push(
            ctx.db.patch(task._id, {
              status: "pending",
              retryCount: newRetryCount,
              claimedBy: undefined,
              startedAt: undefined,
            }),
            ctx.db.insert("taskLogs", {
              taskId: task._id,
              agentId: task.claimedBy,
              message: `Task reset to pending due to timeout (stuck for > 30 min). Retries: ${String(newRetryCount)}/${String(task.maxRetries)}`,
              level: "warn",
              timestamp: now,
            }),
          );
        }
      }
    }

    await Promise.all(writePromises);

    if (!isDone) {
      await ctx.scheduler.runAfter(
        WATCHDOG_CONTINUATION_DELAY_MS,
        internal.watchdog.resetStuckTasks,
        {
          cursor: continueCursor,
        },
      );
    }
  },
});
