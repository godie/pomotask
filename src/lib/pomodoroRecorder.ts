import { incrementRealPomodoros } from "@/db/tasks";
import { createSession } from "@/db/sessions";
import { convex, isConvexConfigured } from "@/lib/convex";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export type PomodoroDataSource = "dexie" | "convex" | "unknown";

// shortcut: module-level source set by __root's auth effect; the timer store
// runs outside React. "unknown" (initial / auth unresolved) drops records
// rather than guessing Dexie — refresh-recovery may fire before __root mounts.
// Upgrade: queue pending records until the source resolves, or pass source
// explicitly if a second store/consumer appears.
let source: PomodoroDataSource = "unknown";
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
  if (source === "convex" && isConvexConfigured) {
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
