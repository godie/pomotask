import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor, act } from "@testing-library/react";
import {
  useConvexAuth,
  useMutation as useConvexMutation,
  useQuery as useConvexQuery,
} from "convex/react";
import { api } from "../../../convex/_generated/api";
import {
  useAllTasks,
  useTasksByProject,
  useCreateTask,
  useUpdateTask,
  useTask,
} from "@/hooks/useTasks";
import * as dbTasks from "@/db/tasks";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

vi.mock("@/db/tasks");

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: false } },
});
const wrapper = ({ children }: { children: React.ReactNode }) => (
  <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
);

describe("useTasks hook", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.clearAllMocks();
  });

  it("fetches tasks by project", async () => {
    const mockTasks = [{ id: "1", name: "Task" }];
    vi.mocked(dbTasks.getTasksByProject).mockResolvedValue(mockTasks as any);
    const { result } = renderHook(() => useTasksByProject("p1"), { wrapper });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data).toEqual(mockTasks);
  });

  it("creates a task and invalidates cache", async () => {
    const newTask = { id: "2", name: "New Task" };
    vi.mocked(dbTasks.createTask).mockResolvedValue(newTask as any);
    const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
    const { result } = renderHook(() => useCreateTask(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        name: "New Task",
        projectId: "p1",
        estimatedPomodoros: 3,
        realPomodoros: 0,
        status: "pending",
      });
    });
    expect(dbTasks.createTask).toHaveBeenCalled();
    expect(invalidateSpy).toHaveBeenCalled();
  });
});

describe("useTask hook", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.clearAllMocks();
  });

  it("fetches single task by id", async () => {
    const mockTask = {
      id: "123",
      name: "Test Task",
      status: "pending" as const,
    };
    vi.mocked(dbTasks.getTaskById).mockResolvedValue(mockTask as any);
    const { result } = renderHook(() => useTask("123"), { wrapper });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data).toEqual(mockTask);
  });

  it("does not fetch when id is undefined", async () => {
    const { result } = renderHook(
      () => useTask(undefined as unknown as string),
      { wrapper },
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();
    expect(dbTasks.getTaskById).not.toHaveBeenCalled();
  });
});

describe("useTasks Convex skip and active query gating", () => {
  beforeEach(() => {
    queryClient.clear();
    vi.clearAllMocks();
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: false,
    });
    vi.mocked(useConvexQuery).mockReturnValue(undefined);
  });

  it("passes literal 'skip' to Convex useQuery for useAllTasks in Dexie mode", () => {
    vi.mocked(dbTasks.getAllTasks).mockResolvedValue([]);
    renderHook(() => useAllTasks(), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listAllPomotaskTasks,
      "skip",
    );
  });

  it("passes literal 'skip' to Convex useQuery for useAllTasks while auth is loading", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: true,
      isAuthenticated: false,
    });
    vi.mocked(dbTasks.getAllTasks).mockResolvedValue([]);
    renderHook(() => useAllTasks(), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listAllPomotaskTasks,
      "skip",
    );
  });

  it("passes literal 'skip' to Convex useQuery for useTasksByProject in Dexie mode", () => {
    vi.mocked(dbTasks.getTasksByProject).mockResolvedValue([]);
    renderHook(() => useTasksByProject("p1"), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listPomotaskTasksByProject,
      "skip",
    );
  });

  it("passes literal 'skip' to Convex useQuery for useTask in Dexie mode", () => {
    vi.mocked(dbTasks.getTaskById).mockResolvedValue(undefined);
    renderHook(() => useTask("t1"), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.getPomotaskTask,
      "skip",
    );
  });

  it("passes literal 'skip' for useTasksByProject('') in Convex mode and stays idle", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    const { result } = renderHook(() => useTasksByProject(""), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listPomotaskTasksByProject,
      "skip",
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("passes literal 'skip' for useTask(undefined) in Convex mode and stays idle", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    const { result } = renderHook(() => useTask(undefined), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.getPomotaskTask,
      "skip",
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("passes {} for useAllTasks in Convex mode and maps Convex documents", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    vi.mocked(useConvexQuery).mockReturnValue([
      {
        _id: "task-1",
        _creationTime: 1000,
        projectId: "proj-1",
        title: "Cloud Task",
        estimatedPomodoros: 2,
        realPomodoros: 1,
        status: "pending",
        createdAt: 1000,
        updatedAt: 1000,
      },
    ]);
    const { result } = renderHook(() => useAllTasks(), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listAllPomotaskTasks,
      {},
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSuccess).toBe(true);
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]?.name).toBe("Cloud Task");
  });

  it("passes { projectId } for useTasksByProject in Convex mode", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    vi.mocked(useConvexQuery).mockReturnValue([]);
    const { result } = renderHook(() => useTasksByProject("proj-1"), {
      wrapper,
    });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listPomotaskTasksByProject,
      { projectId: "proj-1" },
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSuccess).toBe(true);
    expect(result.current.data).toEqual([]);
  });

  it("creates a standalone task without projectId and returns the created task", async () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    const convexMutate = vi.fn().mockResolvedValue("task-new");
    vi.mocked(useConvexMutation).mockReturnValue(convexMutate as any);
    const { result } = renderHook(() => useCreateTask(), { wrapper });
    let created: any;
    await act(async () => {
      created = await result.current.mutateAsync({
        name: "Standalone",
        projectId: null,
        estimatedPomodoros: 8,
        realPomodoros: 0,
        status: "pending",
      });
    });
    expect(convexMutate).toHaveBeenCalledWith({
      title: "Standalone",
      estimatedPomodoros: 8,
    });
    expect(created).toEqual(
      expect.objectContaining({
        id: "task-new",
        name: "Standalone",
        projectId: null,
        estimatedPomodoros: 8,
        status: "pending",
      }),
    );
  });

  it("sends projectId when the task belongs to a project", async () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    const convexMutate = vi.fn().mockResolvedValue("task-project");
    vi.mocked(useConvexMutation).mockReturnValue(convexMutate as any);
    const { result } = renderHook(() => useCreateTask(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        name: "With project",
        projectId: "proj-1",
        estimatedPomodoros: 2,
        realPomodoros: 0,
        status: "pending",
      });
    });
    expect(convexMutate).toHaveBeenCalledWith({
      projectId: "proj-1",
      title: "With project",
      estimatedPomodoros: 2,
    });
  });

  it("clears completedAt with null when reopening a completed task", async () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    const convexMutate = vi.fn().mockResolvedValue(undefined);
    vi.mocked(useConvexMutation).mockReturnValue(convexMutate as any);
    const { result } = renderHook(() => useUpdateTask(), { wrapper });
    await act(async () => {
      await result.current.mutateAsync({
        id: "task-1",
        data: { status: "pending", completedAt: undefined },
      });
    });
    expect(convexMutate).toHaveBeenCalledWith(
      expect.objectContaining({
        taskId: "task-1",
        status: "pending",
        completedAt: null,
      }),
    );
  });

  it("passes { taskId } for useTask in Convex mode", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    vi.mocked(useConvexQuery).mockReturnValue({
      _id: "task-42",
      _creationTime: 2000,
      projectId: "proj-1",
      title: "Focused Task",
      estimatedPomodoros: 4,
      realPomodoros: 2,
      status: "in_progress",
      createdAt: 2000,
      updatedAt: 2000,
    });
    const { result } = renderHook(() => useTask("task-42"), { wrapper });
    expect(useConvexQuery).toHaveBeenCalledWith(api.tasks.getPomotaskTask, {
      taskId: "task-42",
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.id).toBe("task-42");
    expect(result.current.data?.name).toBe("Focused Task");
  });
});
