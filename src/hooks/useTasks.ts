import { useQuery as useReactQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useMutation as useConvexMutation } from "convex/react";
import { api } from "../../convex/_generated/api";
import type { Id } from "../../convex/_generated/dataModel";
import {
  getAllTasks,
  getTasksByProject,
  getTaskById,
  createTask,
  splitTaskInDB,
  updateTask,
  deleteTask,
} from "@/db/tasks";
import { queryKeys } from "@/lib/queryKeys";
import { useDataSource, useDataSourceGetter } from "@/hooks/useDataSource";
import { useConvexQueryWhenActive } from "@/hooks/useConvexQueryWhenActive";
import { mapConvexTaskToPomotask } from "@/lib/convex-mappers";
import type { Task } from "@/types";

// ─── Query hooks ───

export function useAllTasks() {
  const source = useDataSource();

  // Dexie path (always called, disabled when on Convex)
  const dexie = useReactQuery({
    queryKey: queryKeys.tasks.all,
    queryFn: getAllTasks,
    enabled: source === "dexie",
  });

  // Convex path (always called; skipped when not on Convex)
  const convexData = useConvexQueryWhenActive(api.tasks.listAllPomotaskTasks, {});

  if (source === "convex") {
    return {
      data: convexData?.map(mapConvexTaskToPomotask) ?? [],
      isLoading: convexData === undefined,
      isSuccess: convexData !== undefined,
      isError: false,
      error: null,
    };
  }

  return dexie;
}

export function useTasksByProject(projectId: string) {
  const source = useDataSource();

  const dexie = useReactQuery({
    queryKey: queryKeys.tasks.byProject(projectId),
    queryFn: () => getTasksByProject(projectId),
    enabled: !!projectId && source === "dexie",
  });

  const convexData = useConvexQueryWhenActive(
    api.tasks.listPomotaskTasksByProject,
    projectId ? { projectId } : "skip",
  );

  if (source === "convex") {
    // Convex returns empty when projectId is invalid/skip
    const data = convexData ? convexData.map(mapConvexTaskToPomotask) : undefined;
    return {
      data,
      isLoading: convexData === undefined && !!projectId,
      isSuccess: convexData !== undefined,
      isError: false,
      error: null,
    };
  }

  return dexie;
}

export function useTask(id: string | undefined) {
  const source = useDataSource();

  const dexie = useReactQuery({
    queryKey: id ? queryKeys.tasks.detail(id) : ["tasks", "undefined"],
    queryFn: () => {
      if (!id) throw new Error("useTask requires an id");
      return getTaskById(id);
    },
    enabled: !!id && source === "dexie",
  });

  const convexDoc = useConvexQueryWhenActive(
    api.tasks.getPomotaskTask,
    id ? { taskId: id } : "skip",
  );

  if (source === "convex") {
    const mapped = convexDoc ? mapConvexTaskToPomotask(convexDoc) : undefined;
    return {
      data: mapped,
      isLoading: convexDoc === undefined && !!id,
      isSuccess: mapped !== undefined,
      isError: convexDoc === null && !!id,
      error: mapped ? null : (convexDoc === null && !!id ? new Error("Task not found") : null),
    };
  }

  return dexie;
}

// ─── Mutation hooks ───
// All mutations use React Query for consistent return types.
// Backend selection (Dexie vs Convex) uses useDataSourceGetter() to
// avoid stale closures while staying hooks-rules compliant.

export function useCreateTask() {
  const queryClient = useQueryClient();
  const getSource = useDataSourceGetter();
  const convexMutate = useConvexMutation(api.tasks.createPomotaskTask);

  return useMutation({
    mutationFn: async (
      data: Omit<Task, "id" | "createdAt" | "updatedAt">,
    ): Promise<Task> => {
      if (getSource() === "convex") {
        const id = await convexMutate({
          title: data.name,
          estimatedPomodoros: data.estimatedPomodoros,
          ...(data.projectId !== null
            ? { projectId: data.projectId as Id<"projects"> }
            : {}),
        });
        const now = Date.now();
        return {
          ...data,
          id: String(id),
          createdAt: now,
          updatedAt: now,
        };
      }
      return createTask(data);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

export function useUpdateTask() {
  const queryClient = useQueryClient();
  const getSource = useDataSourceGetter();
  const convexMutate = useConvexMutation(api.tasks.updatePomotaskTask);

  return useMutation({
    mutationFn: async ({ id, data }: { id: string; data: Partial<Task> }) => {
      if (getSource() === "convex") {
        // Convex ignores undefined args, so reopening a completed task must
        // send null to clear completedAt.
        const completedAt =
          data.completedAt !== undefined
            ? data.completedAt
            : data.status !== undefined && data.status !== "completed"
              ? null
              : undefined;
        await convexMutate({
          taskId: id as Id<"tasks">,
          title: data.name,
          estimatedPomodoros: data.estimatedPomodoros,
          realPomodoros: data.realPomodoros,
          status: data.status,
          completedAt,
        });
        // Return the projectId so onSuccess can invalidate by-project queries
        return data.projectId;
      }
      return updateTask(id, data);
    },
    onSuccess: (taskOrProjectId) => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks.all });
      // When Convex path was taken, taskOrProjectId is the projectId string
      // When Dexie path was taken, taskOrProjectId is a Task object
      const projectId = typeof taskOrProjectId === "string"
        ? taskOrProjectId
        : taskOrProjectId?.projectId;
      if (projectId != null) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.tasks.byProject(projectId),
        });
      }
    },
  });
}

export function useDeleteTask() {
  const queryClient = useQueryClient();
  const getSource = useDataSourceGetter();
  const convexMutate = useConvexMutation(api.tasks.deletePomotaskTask);

  return useMutation({
    mutationFn: async (id: string) => {
      if (getSource() === "convex") {
        await convexMutate({ taskId: id as Id<"tasks"> });
        return;
      }
      return deleteTask(id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}

export function useSplitTask() {
  const queryClient = useQueryClient();
  const getSource = useDataSourceGetter();
  const convexMutate = useConvexMutation(api.tasks.splitPomotaskTask);

  return useMutation({
    mutationFn: async (id: string) => {
      if (getSource() === "convex") {
        await convexMutate({ taskId: id as Id<"tasks"> });
        return;
      }
      return splitTaskInDB(id);
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.tasks.all });
    },
  });
}
