import {
  getTaskById,
  incrementRealPomodoros,
  updateTask,
} from "@/db/tasks";
import { createSession } from "@/db/sessions";
import { convex, isConvexConfigured } from "@/lib/convex";
import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";

export type PomodoroDataSource = "dexie" | "convex" | "unknown";

// shortcut: module-level source set by __root's auth effect; the timer store
// runs outside React. Initial source comes from configuration: unconfigured
// (offline) builds start at "dexie" so pre-effect refresh-recovery records
// locally as before, while configured builds start "unknown" and drop records
// until auth resolves rather than guessing Dexie with a cloud taskId.
// Upgrade: queue pending records until the source resolves, or pass source
// explicitly if a second store/consumer appears.
let source: PomodoroDataSource = isConvexConfigured ? "unknown" : "dexie";
export function setPomodoroDataSource(next: PomodoroDataSource): void {
  source = next;
}

export async function recordCompletedPomodoro(
  taskId: string | null,
  data: { startedAt: number; durationSeconds: number },
): Promise<void> {
  if (source === "unknown") {
    // shortcut: unknown source drops this session (warn only) instead of
    // guessing Dexie, which would lose cloud-task pomodoros; upgrade: retry queue.
    console.warn(
      "Pomodoro data source unknown, session dropped",
      taskId,
      data,
    );
    return;
  }
  if (source === "convex") {
    if (!isConvexConfigured) {
      console.warn(
        "Pomodoro source is convex but Convex is not configured, session dropped",
        taskId,
        data,
      );
      return;
    }
    try {
      await convex.mutation(api.tasks.completePomotaskPomodoro, {
        taskId: (taskId ?? undefined) as Id<"tasks"> | undefined,
        ...data,
      });
    } catch (e) {
      // shortcut: a failed Convex record drops this session (warn only) instead
      // of writing Dexie, where a cloud task does not exist; upgrade: retry queue.
      console.warn("Convex pomodoro recording failed, session dropped", e);
    }
    return;
  }
  if (taskId) await incrementRealPomodoros(taskId);
  await createSession({
    taskId,
    startedAt: data.startedAt,
    completedAt: Date.now(),
    type: "focus",
    durationSeconds: data.durationSeconds,
  });
}

export async function markTaskInProgress(taskId: string): Promise<void> {
  if (source === "unknown") {
    // shortcut: unknown source no-ops (warn only) instead of guessing Dexie,
    // which would miss cloud tasks; upgrade: retry once source resolves.
    console.warn("Pomodoro data source unknown, task not marked", taskId);
    return;
  }
  if (source === "convex" && !isConvexConfigured) {
    console.warn(
      "Pomodoro source is convex but Convex is not configured, task not marked",
      taskId,
    );
    return;
  }
  try {
    if (source === "convex") {
      const task = (await convex.query(api.tasks.getPomotaskTask, {
        taskId: taskId as Id<"tasks">,
      })) as Doc<"tasks"> | null;
      if (task?.status !== "pending" && task?.status !== "completed") return;
      await convex.mutation(api.tasks.updatePomotaskTask, {
        taskId: taskId as Id<"tasks">,
        status: "in_progress",
        ...(task.status === "completed" ? { completedAt: null } : {}),
      });
      return;
    }
    const task = await getTaskById(taskId);
    if (task?.status === "pending" || task?.status === "completed") {
      await updateTask(taskId, {
        status: "in_progress",
        ...(task.status === "completed" ? { completedAt: undefined } : {}),
      });
    }
  } catch (e) {
    console.warn("markTaskInProgress failed", e);
  }
}
