import { incrementRealPomodoros } from "@/db/tasks";
import { createSession } from "@/db/sessions";
import { convex, isConvexConfigured } from "@/lib/convex";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export type PomodoroDataSource = "dexie" | "convex";

// shortcut: module-level source set once by __root from useDataSource(); the
// timer store runs outside React. Upgrade: pass source explicitly if a second
// store/consumer appears.
let source: PomodoroDataSource = "dexie";
export function setPomodoroDataSource(next: PomodoroDataSource): void {
  source = next;
}

export async function recordCompletedPomodoro(
  taskId: string | null,
  data: { startedAt: number; durationSeconds: number },
): Promise<void> {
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
