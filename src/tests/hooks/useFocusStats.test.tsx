import { describe, it, expect, vi, beforeEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { useConvexAuth, useQuery as useConvexQuery } from "convex/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import React from "react";
import { api } from "../../../convex/_generated/api";
import { useFocusStats } from "@/hooks/useFocusStats";
import * as dbSessions from "@/db/sessions";

vi.mock("@/db/sessions");

const createWrapper = () => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return ({ children }: { children: React.ReactNode }) => (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
};

describe("useFocusStats hook", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: false,
    });
    vi.mocked(useConvexQuery).mockReturnValue(undefined);
    vi.mocked(dbSessions.getAllFocusSessions).mockResolvedValue([]);
  });

  it("passes literal 'skip' to Convex useQuery in Dexie mode", async () => {
    const { result } = renderHook(() => useFocusStats(), {
      wrapper: createWrapper(),
    });

    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listFocusSessions,
      "skip",
    );

    await waitFor(() => {
      expect(result.current.isLoading).toBe(false);
    });
    expect(result.current.streakDays).toBe(0);
    expect(result.current.totalFocusedLabel).toBe("0m");
  });

  it("passes literal 'skip' to Convex useQuery while auth is loading", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: true,
      isAuthenticated: false,
    });

    renderHook(() => useFocusStats(), { wrapper: createWrapper() });

    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listFocusSessions,
      "skip",
    );
  });

  it("passes {} to Convex useQuery in Convex mode and computes stats from live sessions", () => {
    vi.mocked(useConvexAuth).mockReturnValue({
      isLoading: false,
      isAuthenticated: true,
    });
    const now = Date.now();
    vi.mocked(useConvexQuery).mockReturnValue([
      {
        _id: "sess-1",
        taskId: "task-1",
        startedAt: now - 1500_000,
        completedAt: now,
        type: "focus",
        durationSeconds: 1500,
      },
    ]);

    const { result } = renderHook(() => useFocusStats(), {
      wrapper: createWrapper(),
    });

    expect(useConvexQuery).toHaveBeenCalledWith(
      api.tasks.listFocusSessions,
      {},
    );
    expect(result.current.isLoading).toBe(false);
    expect(result.current.streakDays).toBe(1);
    expect(result.current.totalFocusedLabel).toBe("25m");
  });
});
