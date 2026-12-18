import {
  isCloudConfigured,
  markCloudTaskInProgress,
  recordCloudPomodoro,
} from "@/lib/cloudPomodoroStore";
import {
  markLocalTaskInProgress,
  recordLocalPomodoro,
} from "@/lib/localPomodoroStore";

export type PomodoroDataSource = "dexie" | "convex" | "unknown";

// shortcut: module-level source set by __root's auth effect; the timer store
// runs outside React. Initial source comes from configuration: unconfigured
// (offline) builds start at "dexie" so pre-effect refresh-recovery records
// locally as before, while configured builds start "unknown" and drop records
// until auth resolves rather than guessing Dexie with a cloud taskId.
// Upgrade: queue pending records until the source resolves, or pass source
// explicitly if a second store/consumer appears.
let source: PomodoroDataSource = isCloudConfigured() ? "unknown" : "dexie";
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
    console.warn("Pomodoro data source unknown, session dropped", taskId, data);
    return;
  }
  if (source === "convex") {
    if (!isCloudConfigured()) {
      console.warn(
        "Pomodoro source is convex but Convex is not configured, session dropped",
        taskId,
        data,
      );
      return;
    }
    try {
      await recordCloudPomodoro(taskId, data);
    } catch (e) {
      // shortcut: a failed Convex record drops this session (warn only) instead
      // of writing Dexie, where a cloud task does not exist; upgrade: retry queue.
      console.warn("Convex pomodoro recording failed, session dropped", e);
    }
    return;
  }
  await recordLocalPomodoro(taskId, data);
}

export async function markTaskInProgress(taskId: string): Promise<void> {
  if (source === "unknown") {
    // shortcut: unknown source no-ops (warn only) instead of guessing Dexie,
    // which would miss cloud tasks; upgrade: retry once source resolves.
    console.warn("Pomodoro data source unknown, task not marked", taskId);
    return;
  }
  if (source === "convex" && !isCloudConfigured()) {
    console.warn(
      "Pomodoro source is convex but Convex is not configured, task not marked",
      taskId,
    );
    return;
  }
  try {
    if (source === "convex") {
      await markCloudTaskInProgress(taskId);
    } else {
      await markLocalTaskInProgress(taskId);
    }
  } catch (e) {
    console.warn("markTaskInProgress failed", e);
  }
}
