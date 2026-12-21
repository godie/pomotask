import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import {
  useTimerStore,
  recoverRunningTimerAfterHydration,
} from "@/stores/timerStore";
import {
  FOCUS_DURATION,
  SHORT_BREAK,
  LONG_BREAK,
  POMODOROS_UNTIL_LONG_BREAK,
} from "@/lib/pomodoro";
import {
  markTaskInProgress,
  recordCompletedPomodoro,
} from "@/lib/pomodoroRecorder";

vi.mock("@/lib/pomodoroRecorder", () => ({
  recordCompletedPomodoro: vi.fn().mockResolvedValue("recorded"),
  markTaskInProgress: vi.fn().mockResolvedValue("recorded"),
}));

// Reset Zustand store between tests
beforeEach(async () => {
  localStorage.clear();
  act(() => {
    useTimerStore.getState().reset();
  });
  useTimerStore.setState({
    status: "idle",
    mode: "focus",
    dataSource: "dexie",
    secondsLeft: FOCUS_DURATION,
    focusSeconds: FOCUS_DURATION,
    shortBreakSeconds: SHORT_BREAK,
    longBreakSeconds: LONG_BREAK,
    pomodorosUntilLongBreak: POMODOROS_UNTIL_LONG_BREAK,
    blockFocusSeconds: FOCUS_DURATION,
    pomodorosCompleted: 0,
    activeTaskId: null,
    lastTickAt: null,
    pendingRecords: [],
    pendingMarks: [],
  });
  await useTimerStore.getState().flushPending();
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("timerStore — initial state", () => {
  it("starts idle with full focus duration", () => {
    const { result } = renderHook(() => useTimerStore());
    expect(result.current.status).toBe("idle");
    expect(result.current.mode).toBe("focus");
    expect(result.current.secondsLeft).toBe(FOCUS_DURATION);
    expect(result.current.activeTaskId).toBeNull();
  });
});

describe("timerStore — start / pause / resume", () => {
  it("transitions from idle to running on start", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      result.current.start();
    });
    expect(result.current.status).toBe("running");
  });

  it("pauses when running", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      result.current.start();
    });
    act(() => {
      result.current.pause();
    });
    expect(result.current.status).toBe("paused");
  });

  it("resumes from paused", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      result.current.start();
    });
    act(() => {
      result.current.pause();
    });
    act(() => {
      result.current.resume();
    });
    expect(result.current.status).toBe("running");
  });

  it("ticks after resume from paused", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({ status: "paused", secondsLeft: 100 });
      result.current.resume();
    });
    act(() => {
      result.current.tick();
    });
    expect(result.current.secondsLeft).toBe(99);
  });
});

describe("timerStore — reset", () => {
  it("resets to initial focus state", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      result.current.start();
    });
    act(() => {
      result.current.reset();
    });
    expect(result.current.status).toBe("idle");
    expect(result.current.secondsLeft).toBe(FOCUS_DURATION);
    expect(result.current.mode).toBe("focus");
  });
});

describe("timerStore — setActiveTask", () => {
  it("sets the active task id", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      result.current.setActiveTask("task-123");
    });
    expect(result.current.activeTaskId).toBe("task-123");
  });

  it("clears the active task with null", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      result.current.setActiveTask("task-123");
    });
    act(() => {
      result.current.setActiveTask(null);
    });
    expect(result.current.activeTaskId).toBeNull();
  });
});

describe("timerStore — break transitions", () => {
  it("transitions to short break after first Pomodoro", async () => {
    const { result } = renderHook(() => useTimerStore());
    await act(async () => {
      useTimerStore.setState({
        pomodorosCompleted: 0,
        status: "idle",
        mode: "focus",
      });
      await result.current.skip();
    });
    expect(result.current.mode).toBe("short_break");
    expect(result.current.secondsLeft).toBe(SHORT_BREAK);
  });

  it("transitions to long break after 4 Pomodoros", async () => {
    const { result } = renderHook(() => useTimerStore());
    await act(async () => {
      useTimerStore.setState({
        pomodorosCompleted: POMODOROS_UNTIL_LONG_BREAK - 1,
        status: "running",
        mode: "focus",
      });
      await result.current.skip(true);
    });
    expect(result.current.mode).toBe("long_break");
    expect(result.current.secondsLeft).toBe(LONG_BREAK);
  });

  it("uses configured durations after a completed focus", async () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      result.current.setDurations({ shortBreakSeconds: 60 });
      useTimerStore.setState({ activeTaskId: null, status: "running" });
    });
    await act(async () => {
      await result.current.skip(true);
    });
    expect(result.current.mode).toBe("short_break");
    expect(result.current.secondsLeft).toBe(60);
  });
});

describe("timerStore — tick", () => {
  it("decrements secondsLeft on tick", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({ status: "running", secondsLeft: 100 });
      result.current.tick();
    });
    expect(result.current.secondsLeft).toBe(99);
  });

  it("completes session when secondsLeft reaches 0", async () => {
    const { result } = renderHook(() => useTimerStore());
    await act(async () => {
      useTimerStore.setState({ status: "running", secondsLeft: 1 });
      result.current.tick();
    });
    expect(result.current.status).toBe("idle");
    expect(result.current.mode).not.toBe("focus");
  });
});

describe("timerStore — refresh recovery", () => {
  it("subtracts elapsed time and restarts interval after hydration", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({
        status: "running",
        secondsLeft: 100,
        lastTickAt: Date.now() - 10_000,
      });
      recoverRunningTimerAfterHydration(useTimerStore.getState());
    });
    expect(result.current.secondsLeft).toBe(90);
    act(() => {
      result.current.tick();
    });
    expect(result.current.secondsLeft).toBe(89);
  });

  it("recovers running timer even when lastTickAt is missing", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({
        status: "running",
        secondsLeft: 60,
        lastTickAt: null,
      });
      recoverRunningTimerAfterHydration(useTimerStore.getState());
    });
    expect(result.current.secondsLeft).toBe(60);
    act(() => {
      result.current.tick();
    });
    expect(result.current.secondsLeft).toBe(59);
  });

  it("triggers skip when timer expired during refresh", async () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({
        status: "running",
        mode: "focus",
        secondsLeft: 5,
        lastTickAt: Date.now() - 10_000,
      });
      recoverRunningTimerAfterHydration(useTimerStore.getState());
    });
    await act(async () => {
      vi.runAllTimers();
    });
    expect(result.current.status).toBe("idle");
    expect(result.current.mode).toBe("short_break");
  });
});

describe("timerStore — side effects", () => {
  it("marks the active task in_progress on start, but not on resume", () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({ activeTaskId: "task-1", status: "idle" });
      result.current.start();
    });
    expect(markTaskInProgress).toHaveBeenCalledWith("dexie", "task-1");
    act(() => {
      result.current.pause();
      result.current.resume();
    });
    expect(markTaskInProgress).toHaveBeenCalledTimes(1);
  });

  it("calls recordCompletedPomodoro when focus completes", async () => {
    const { result } = renderHook(() => useTimerStore());
    await act(async () => {
      useTimerStore.setState({
        mode: "focus",
        activeTaskId: "task-1",
        secondsLeft: 0,
        status: "running",
      });
      await result.current.skip(true);
    });

    expect(recordCompletedPomodoro).toHaveBeenCalledWith(
      "dexie",
      "task-1",
      expect.objectContaining({ durationSeconds: FOCUS_DURATION }),
    );
  });

  it("queues a dropped record and replays it when the source resolves", async () => {
    const { result } = renderHook(() => useTimerStore());
    vi.mocked(recordCompletedPomodoro).mockResolvedValueOnce("dropped-unknown");
    act(() => {
      useTimerStore.setState({
        mode: "focus",
        activeTaskId: "task-1",
        secondsLeft: 0,
        status: "running",
      });
    });
    await act(async () => {
      await result.current.skip(true);
    });
    expect(result.current.pendingRecords).toHaveLength(1);

    vi.mocked(recordCompletedPomodoro).mockResolvedValue("recorded");
    await act(async () => {
      result.current.setDataSource("dexie");
    });
    expect(recordCompletedPomodoro).toHaveBeenCalledWith(
      "dexie",
      "task-1",
      expect.objectContaining({ durationSeconds: FOCUS_DURATION }),
    );
    expect(result.current.pendingRecords).toHaveLength(0);
  });

  it("persists pending records and marks so a refresh does not drop them", async () => {
    const { result } = renderHook(() => useTimerStore());
    vi.mocked(markTaskInProgress).mockResolvedValueOnce("failed");
    await act(async () => {
      useTimerStore.setState({ activeTaskId: "task-1", status: "idle" });
      result.current.start();
    });
    expect(result.current.pendingMarks).toEqual(["task-1"]);

    vi.mocked(recordCompletedPomodoro).mockResolvedValueOnce("failed");
    await act(async () => {
      useTimerStore.setState({
        mode: "focus",
        activeTaskId: "task-1",
        secondsLeft: 0,
        status: "running",
      });
      await result.current.skip(true);
    });
    expect(result.current.pendingRecords).toHaveLength(1);

    const stored = JSON.parse(
      localStorage.getItem("pomotask-timer") ?? "{}",
    ) as { state?: Record<string, unknown> };
    expect(stored.state?.pendingMarks).toEqual(["task-1"]);
    expect(stored.state?.pendingRecords).toHaveLength(1);
  });

  it("retries failed session writes after a delay", async () => {
    const { result } = renderHook(() => useTimerStore());
    vi.mocked(recordCompletedPomodoro).mockResolvedValueOnce("failed");
    await act(async () => {
      useTimerStore.setState({
        mode: "focus",
        activeTaskId: "task-1",
        secondsLeft: 0,
        status: "running",
      });
      await result.current.skip(true);
    });
    expect(result.current.pendingRecords).toHaveLength(1);

    vi.mocked(recordCompletedPomodoro).mockResolvedValue("recorded");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(recordCompletedPomodoro).toHaveBeenCalledTimes(2);
    expect(result.current.pendingRecords).toHaveLength(0);
  });

  it("retries failed task mark writes after a delay", async () => {
    const { result } = renderHook(() => useTimerStore());
    vi.mocked(markTaskInProgress).mockResolvedValueOnce("failed");
    await act(async () => {
      useTimerStore.setState({ activeTaskId: "task-1", status: "idle" });
      result.current.start();
    });
    expect(result.current.pendingMarks).toEqual(["task-1"]);

    vi.mocked(markTaskInProgress).mockResolvedValue("recorded");
    await act(async () => {
      await vi.advanceTimersByTimeAsync(5000);
    });
    expect(markTaskInProgress).toHaveBeenCalledTimes(2);
    expect(result.current.pendingMarks).toEqual([]);
  });

  it("records the block's duration when focusSeconds changes mid-run", async () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({
        mode: "focus",
        activeTaskId: "task-1",
        secondsLeft: FOCUS_DURATION,
        status: "idle",
      });
      result.current.start();
      result.current.setDurations({ focusSeconds: 50 * 60 });
      useTimerStore.setState({ secondsLeft: 0 });
    });
    await act(async () => {
      await result.current.skip(true);
    });
    expect(recordCompletedPomodoro).toHaveBeenCalledWith(
      "dexie",
      "task-1",
      expect.objectContaining({ durationSeconds: FOCUS_DURATION }),
    );
  });

  it("user skip during focus does not count a pomodoro", async () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({ activeTaskId: "task-1", status: "running" });
      result.current.start();
    });
    await act(async () => {
      await result.current.skip();
    });
    expect(recordCompletedPomodoro).not.toHaveBeenCalled();
    expect(result.current.mode).toBe("short_break");
    expect(result.current.pomodorosCompleted).toBe(0);
  });

  it("requests notification permission when sending notification and permission is default", async () => {
    const originalNotification = global.Notification;
    const requestPermissionMock = vi.fn().mockResolvedValue("granted");
    const notificationConstructorMock = vi.fn();

    const MockNotification = function (
      _title: string,
      _options?: { body: string; icon?: string },
    ) {
      notificationConstructorMock();
    } as any;
    MockNotification.permission = "default";
    MockNotification.requestPermission = requestPermissionMock;
    global.Notification = MockNotification;

    const { result } = renderHook(() => useTimerStore());
    await act(async () => {
      useTimerStore.setState({
        mode: "focus",
        secondsLeft: 0,
        status: "running",
      });
      await result.current.skip();
    });

    expect(requestPermissionMock).toHaveBeenCalled();
    global.Notification = originalNotification;
  });

  it("does not request permission when already denied", async () => {
    const originalNotification = global.Notification;
    const requestPermissionMock = vi.fn();

    (global.Notification as any) = {
      permission: "denied",
      requestPermission: requestPermissionMock,
    };

    const { result } = renderHook(() => useTimerStore());
    await act(async () => {
      useTimerStore.setState({
        mode: "focus",
        secondsLeft: 0,
        status: "running",
      });
      await result.current.skip();
    });

    expect(requestPermissionMock).not.toHaveBeenCalled();
    global.Notification = originalNotification;
  });
});

describe("timerStore — legacy block duration clamp", () => {
  it("records duration 0 when secondsLeft exceeds blockFocusSeconds", async () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({
        activeTaskId: "task-1",
        status: "running",
        mode: "focus",
        secondsLeft: 2400,
        blockFocusSeconds: 1500,
      });
    });
    await act(async () => {
      await result.current.skip(true);
    });
    expect(recordCompletedPomodoro).toHaveBeenCalledWith(
      "dexie",
      "task-1",
      expect.objectContaining({ durationSeconds: 0 }),
    );
  });

  it("subtracts real elapsed time when the interval was throttled", async () => {
    const { result } = renderHook(() => useTimerStore());
    act(() => {
      useTimerStore.setState({
        status: "running",
        mode: "focus",
        secondsLeft: 1500,
        lastTickAt: Date.now() - 61_000,
      });
    });
    act(() => {
      result.current.tick();
    });
    expect(result.current.secondsLeft).toBe(1500 - 61);
  });
});
