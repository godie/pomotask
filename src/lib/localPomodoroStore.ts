import { createSession } from "@/db/sessions";
import { getTaskById, incrementRealPomodoros, updateTask } from "@/db/tasks";

export async function recordLocalPomodoro(
  taskId: string | null,
  data: { startedAt: number; durationSeconds: number },
): Promise<void> {
  if (taskId) await incrementRealPomodoros(taskId);
  await createSession({
    taskId,
    startedAt: data.startedAt,
    completedAt: Date.now(),
    type: "focus",
    durationSeconds: data.durationSeconds,
  });
}

export async function markLocalTaskInProgress(taskId: string): Promise<void> {
  const task = await getTaskById(taskId);
  if (task?.status === "pending" || task?.status === "completed") {
    await updateTask(taskId, {
      status: "in_progress",
      ...(task.status === "completed" ? { completedAt: undefined } : {}),
    });
  }
}
