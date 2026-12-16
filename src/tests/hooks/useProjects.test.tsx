import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useConvexAuth, useQuery as useConvexQuery } from "convex/react";
import { api } from "../../../convex/_generated/api";
import { useProjects, useProject, useUpdateProject } from "@/hooks/useProjects";
import * as dbProjects from "@/db/projects";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";

vi.mock("@/db/projects");

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

describe("useProjects hook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches all projects", async () => {
    const mockProjects = [{ id: "1", name: "Test" }];
    vi.mocked(dbProjects.getAllProjects).mockResolvedValue(mockProjects as any);
    const { result } = renderHook(() => useProjects(), {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data).toEqual(mockProjects);
  });
});

describe("useProject hook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("fetches single project by id", async () => {
    const mockProject = {
      id: "123",
      name: "Test Project",
      color: "#ff0000",
      createdAt: 1000,
      updatedAt: 1000,
    };
    vi.mocked(dbProjects.getProjectById).mockResolvedValue(mockProject as any);
    const { result } = renderHook(() => useProject("123"), {
      wrapper: createWrapper(),
    });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data).toEqual(mockProject);
  });

  it("does not fetch when id is undefined", async () => {
    const { result } = renderHook(
      () => useProject(undefined as unknown as string),
      { wrapper: createWrapper() },
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toBeUndefined();
    expect(dbProjects.getProjectById).not.toHaveBeenCalled();
  });
});

describe("useUpdateProject hook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("updates project and invalidates cache", async () => {
    vi.mocked(dbProjects.updateProject).mockResolvedValue({
      id: "123",
      name: "Updated",
    } as any);
    const { result } = renderHook(() => useUpdateProject(), {
      wrapper: createWrapper(),
    });
    result.current.mutate({ id: "123", data: { name: "Updated" } });
    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(dbProjects.updateProject).toHaveBeenCalledWith("123", {
      name: "Updated",
    });
  });
});

describe("useProjects Convex skip and active query gating", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: false,
    });
    vi.mocked(useConvexQuery).mockReturnValue(undefined);
  });

  it("passes literal 'skip' to Convex useQuery for useProjects in Dexie mode", () => {
    vi.mocked(dbProjects.getAllProjects).mockResolvedValue([]);
    renderHook(() => useProjects(), { wrapper: createWrapper() });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.projects.listProjects,
      "skip",
    );
  });

  it("passes literal 'skip' to Convex useQuery for useProjects while auth is loading", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: true,
      isAuthenticated: false,
    });
    vi.mocked(dbProjects.getAllProjects).mockResolvedValue([]);
    renderHook(() => useProjects(), { wrapper: createWrapper() });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.projects.listProjects,
      "skip",
    );
  });

  it("passes literal 'skip' to Convex useQuery for useProject in Dexie mode", () => {
    vi.mocked(dbProjects.getProjectById).mockResolvedValue(undefined);
    renderHook(() => useProject("proj-1"), { wrapper: createWrapper() });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.projects.getProject,
      "skip",
    );
  });

  it("passes literal 'skip' for useProject(undefined) in Convex mode and stays idle", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    const { result } = renderHook(() => useProject(undefined), {
      wrapper: createWrapper(),
    });
    expect(useConvexQuery).toHaveBeenCalledWith(
      api.projects.getProject,
      "skip",
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
    expect(result.current.data).toBeUndefined();
  });

  it("passes {} for useProjects in Convex mode and maps Convex documents", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    vi.mocked(useConvexQuery).mockReturnValue([
      {
        _id: "proj-1",
        _creationTime: 1000,
        name: "Cloud Project",
        color: "#ff2d78",
        createdAt: 1000,
        updatedAt: 1000,
      },
    ]);
    const { result } = renderHook(() => useProjects(), {
      wrapper: createWrapper(),
    });
    expect(useConvexQuery).toHaveBeenCalledWith(api.projects.listProjects, {});
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSuccess).toBe(true);
    expect(result.current.data).toHaveLength(1);
    expect(result.current.data?.[0]?.name).toBe("Cloud Project");
  });

  it("passes { projectId } for useProject in Convex mode", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    vi.mocked(useConvexQuery).mockReturnValue({
      _id: "proj-99",
      _creationTime: 1500,
      name: "Deep Work",
      color: "#6366f1",
      createdAt: 1500,
      updatedAt: 1500,
    });
    const { result } = renderHook(() => useProject("proj-99"), {
      wrapper: createWrapper(),
    });
    expect(useConvexQuery).toHaveBeenCalledWith(api.projects.getProject, {
      projectId: "proj-99",
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isError).toBe(false);
    expect(result.current.data?.id).toBe("proj-99");
    expect(result.current.data?.name).toBe("Deep Work");
  });

  it("returns Project not found error when getProject returns null in Convex mode", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    vi.mocked(useConvexQuery).mockReturnValue(null);
    const { result } = renderHook(() => useProject("proj-unauthorized"), {
      wrapper: createWrapper(),
    });
    expect(useConvexQuery).toHaveBeenCalledWith(api.projects.getProject, {
      projectId: "proj-unauthorized",
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.isSuccess).toBe(false);
    expect(result.current.isError).toBe(true);
    expect(result.current.data).toBeUndefined();
    expect(result.current.error?.message).toBe("Project not found");
  });
});
