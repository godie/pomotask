import { describe, it, expect, vi, beforeEach } from "vitest";

vi.mock("@/db/tasks", () => ({
  incrementRealPomodoros: vi.fn().mockResolvedValue(undefined),
  getTaskById: vi.fn(),
  updateTask: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/db/sessions", () => ({
  createSession: vi.fn().mockResolvedValue({}),
}));
vi.mock("@/lib/convex", () => ({
  convex: {
    mutation: vi.fn().mockResolvedValue("session-1"),
    query: vi.fn(),
  },
  isConvexConfigured: true,
}));

import {
  markTaskInProgress,
  recordCompletedPomodoro,
  setPomodoroDataSource,
} from "@/lib/pomodoroRecorder";
import { getTaskById, incrementRealPomodoros, updateTask } from "@/db/tasks";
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

describe("markTaskInProgress", () => {
  it("marks a pending Dexie task in_progress", async () => {
    setPomodoroDataSource("dexie");
    vi.mocked(getTaskById).mockResolvedValue({
      id: "task-1",
      status: "pending",
    } as never);
    await markTaskInProgress("task-1");
    expect(updateTask).toHaveBeenCalledWith("task-1", {
      status: "in_progress",
    });
  });

  it("reopens a completed task to in_progress", async () => {
    setPomodoroDataSource("dexie");
    vi.mocked(getTaskById).mockResolvedValue({
      id: "task-1",
      status: "completed",
    } as never);
    await markTaskInProgress("task-1");
    expect(updateTask).toHaveBeenCalledWith("task-1", {
      status: "in_progress",
      completedAt: undefined,
    });
  });

  it("leaves a divided task untouched", async () => {
    setPomodoroDataSource("dexie");
    vi.mocked(getTaskById).mockResolvedValue({
      id: "task-1",
      status: "divided",
    } as never);
    await markTaskInProgress("task-1");
    expect(updateTask).not.toHaveBeenCalled();
  });

  it("leaves an in_progress task untouched", async () => {
    setPomodoroDataSource("dexie");
    vi.mocked(getTaskById).mockResolvedValue({
      id: "task-1",
      status: "in_progress",
    } as never);
    await markTaskInProgress("task-1");
    expect(updateTask).not.toHaveBeenCalled();
  });

  it("warns and no-ops while source is unknown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    setPomodoroDataSource("unknown");
    await markTaskInProgress("task-1");
    expect(warn).toHaveBeenCalled();
    expect(getTaskById).not.toHaveBeenCalled();
    expect(updateTask).not.toHaveBeenCalled();
    expect(convex.query).not.toHaveBeenCalled();
    expect(convex.mutation).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it("marks a pending Convex task in_progress", async () => {
    setPomodoroDataSource("convex");
    vi.mocked(convex.query).mockResolvedValue({
      status: "pending",
    } as never);
    await markTaskInProgress("task-1");
    expect(convex.query).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ taskId: "task-1" }),
    );
    expect(convex.mutation).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({ taskId: "task-1", status: "in_progress" }),
    );
    expect(updateTask).not.toHaveBeenCalled();
  });

  it("leaves a divided Convex task untouched", async () => {
    setPomodoroDataSource("convex");
    vi.mocked(convex.query).mockResolvedValue({
      status: "divided",
    } as never);
    await markTaskInProgress("task-1");
    expect(convex.mutation).not.toHaveBeenCalled();
    expect(updateTask).not.toHaveBeenCalled();
  });
});

// Must stay last in this file: it resets the module registry.
describe("pomodoroRecorder — offline default", () => {
  it("defaults to dexie before any setPomodoroDataSource call when convex is not configured", async () => {
    vi.resetModules();
    const mutation = vi.fn().mockResolvedValue("unused");
    vi.doMock("@/lib/convex", () => ({
      convex: { mutation, query: vi.fn() },
      isConvexConfigured: false,
    }));
    try {
      const fresh = await import("@/lib/pomodoroRecorder");
      const tasksMock = await import("@/db/tasks");
      const sessionsMock = await import("@/db/sessions");
      await fresh.recordCompletedPomodoro("task-1", {
        startedAt: 1000,
        durationSeconds: 1500,
      });
      expect(tasksMock.incrementRealPomodoros).toHaveBeenCalledWith("task-1");
      expect(sessionsMock.createSession).toHaveBeenCalledWith(
        expect.objectContaining({ taskId: "task-1", durationSeconds: 1500 }),
      );
      expect(mutation).not.toHaveBeenCalled();
    } finally {
      vi.doUnmock("@/lib/convex");
      vi.resetModules();
    }
  });

  it("warns and drops without touching Dexie when source is convex but Convex is not configured", async () => {
    vi.resetModules();
    const mutation = vi.fn().mockResolvedValue("unused");
    const query = vi.fn().mockResolvedValue(null);
    vi.doMock("@/lib/convex", () => ({
      convex: { mutation, query },
      isConvexConfigured: false,
    }));
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const fresh = await import("@/lib/pomodoroRecorder");
      const tasksMock = await import("@/db/tasks");
      const sessionsMock = await import("@/db/sessions");
      fresh.setPomodoroDataSource("convex");
      await fresh.recordCompletedPomodoro("task-1", {
        startedAt: 1000,
        durationSeconds: 1500,
      });
      await fresh.markTaskInProgress("task-1");
      expect(warn).toHaveBeenCalled();
      expect(tasksMock.incrementRealPomodoros).not.toHaveBeenCalled();
      expect(tasksMock.getTaskById).not.toHaveBeenCalled();
      expect(tasksMock.updateTask).not.toHaveBeenCalled();
      expect(sessionsMock.createSession).not.toHaveBeenCalled();
      expect(mutation).not.toHaveBeenCalled();
      expect(query).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
      vi.doUnmock("@/lib/convex");
      vi.resetModules();
    }
  });
});
