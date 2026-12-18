import {
  isCloudConfigured,
  markCloudTaskInProgress,
  recordCloudPomodoro,
} from "@/lib/cloudPomodoroStore";
import type { PomodoroDataSource } from "@/lib/dataSourceConfig";
import {
  markLocalTaskInProgress,
  recordLocalPomodoro,
} from "@/lib/localPomodoroStore";

export type { PomodoroDataSource } from "@/lib/dataSourceConfig";

export type PomodoroWriteResult =
  | "recorded"
  | "dropped-unknown"
  | "dropped-unconfigured"
  | "failed";

type RecordData = { startedAt: number; durationSeconds: number };

export async function recordCompletedPomodoro(
  source: PomodoroDataSource,
  taskId: string | null,
  data: RecordData,
): Promise<PomodoroWriteResult> {
  if (source === "unknown") {
    console.warn("Pomodoro data source unknown, session dropped", taskId, data);
    return "dropped-unknown";
  }
  if (source === "convex") {
    if (!isCloudConfigured()) {
      console.warn(
        "Pomodoro source is convex but Convex is not configured, session dropped",
        taskId,
        data,
      );
      return "dropped-unconfigured";
    }
    try {
      await recordCloudPomodoro(taskId, data);
      return "recorded";
    } catch (e) {
      console.warn("Convex pomodoro recording failed, session dropped", e);
      return "failed";
    }
  }
  await recordLocalPomodoro(taskId, data);
  return "recorded";
}

export async function markTaskInProgress(
  source: PomodoroDataSource,
  taskId: string,
): Promise<PomodoroWriteResult> {
  if (source === "unknown") {
    console.warn("Pomodoro data source unknown, task not marked", taskId);
    return "dropped-unknown";
  }
  if (source === "convex" && !isCloudConfigured()) {
    console.warn(
      "Pomodoro source is convex but Convex is not configured, task not marked",
      taskId,
    );
    return "dropped-unconfigured";
  }
  try {
    if (source === "convex") await markCloudTaskInProgress(taskId);
    else await markLocalTaskInProgress(taskId);
    return "recorded";
  } catch (e) {
    console.warn("markTaskInProgress failed", e);
    return "failed";
  }
}
