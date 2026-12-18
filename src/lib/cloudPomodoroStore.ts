import { convex, isConvexConfigured } from "@/lib/convex";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";

export function isCloudConfigured(): boolean {
  return isConvexConfigured;
}

export async function recordCloudPomodoro(
  taskId: string | null,
  data: { startedAt: number; durationSeconds: number },
): Promise<void> {
  await convex.mutation(api.tasks.completePomotaskPomodoro, {
    taskId: (taskId ?? undefined) as Id<"tasks"> | undefined,
    ...data,
  });
}

export async function markCloudTaskInProgress(taskId: string): Promise<void> {
  const task = await convex.query(api.tasks.getPomotaskTask, {
    taskId: taskId as Id<"tasks">,
  });
  if (task?.status !== "pending" && task?.status !== "completed") return;
  await convex.mutation(api.tasks.updatePomotaskTask, {
    taskId: taskId as Id<"tasks">,
    status: "in_progress",
    ...(task.status === "completed" ? { completedAt: null } : {}),
  });
}
