import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/db/tasks", () => ({
  incrementRealPomodoros: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/db/sessions", () => ({
  createSession: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/lib/convex", () => ({
  convex: { mutation: vi.fn().mockResolvedValue("session-1") },
  isConvexConfigured: true,
}));

import {
  recordCompletedPomodoro,
  setPomodoroDataSource,
} from "@/lib/pomodoroRecorder";
import { incrementRealPomodoros } from "@/db/tasks";
import { createSession } from "@/db/sessions";
import { convex } from "@/lib/convex";

beforeEach(() => vi.clearAllMocks());

describe("pomodoroRecorder", () => {
  it("records to Dexie in dexie mode", async () => {
    setPomodoroDataSource("dexie");
    await recordCompletedPomodoro("task-1", {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(incrementRealPomodoros).toHaveBeenCalledWith("task-1");
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: "task-1", durationSeconds: 1500 }),
    );
    expect(convex.mutation).not.toHaveBeenCalled();
  });

  it("records to Convex in convex mode", async () => {
    setPomodoroDataSource("convex");
    await recordCompletedPomodoro("task-1", {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(convex.mutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ taskId: "task-1", durationSeconds: 1500 }),
    );
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
  });

  it("records a free session (no task) in dexie mode without incrementing", async () => {
    setPomodoroDataSource("dexie");
    await recordCompletedPomodoro(null, {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
    expect(createSession).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: null, durationSeconds: 1500 }),
    );
  });

  it("drops the session without touching either store while source is unknown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setPomodoroDataSource("unknown");
    await recordCompletedPomodoro("task-1", {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(warn).toHaveBeenCalled();
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    expect(convex.mutation).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("drops the session (no Dexie fallback) when Convex recording fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setPomodoroDataSource("convex");
    vi.mocked(convex.mutation).mockRejectedValueOnce(new Error("offline"));
    await recordCompletedPomodoro("task-1", {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(warn).toHaveBeenCalled();
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
    expect(createSession).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("records a free session in convex mode without a taskId", async () => {
    setPomodoroDataSource("convex");
    await recordCompletedPomodoro(null, {
      startedAt: 1000,
      durationSeconds: 1500,
    });
    expect(convex.mutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ taskId: undefined, durationSeconds: 1500 }),
    );
    expect(incrementRealPomodoros).not.toHaveBeenCalled();
  });
});
