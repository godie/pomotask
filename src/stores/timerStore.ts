import { create } from "zustand";
import { persist } from "zustand/middleware";
import {
  FOCUS_DURATION,
  LONG_BREAK,
  POMODOROS_UNTIL_LONG_BREAK,
  SHORT_BREAK,
  durationForMode,
} from "@/lib/pomodoro";
import {
  initialPomodoroDataSource,
  type PomodoroDataSource,
} from "@/lib/dataSourceConfig";
import {
  markTaskInProgress,
  recordCompletedPomodoro,
  type PomodoroWriteResult,
} from "@/lib/pomodoroRecorder";

export interface PendingPomodoroRecord {
  taskId: string | null;
  data: { startedAt: number; durationSeconds: number };
}

type TimerMode = "focus" | "short_break" | "long_break";
export type TimerStatus = "idle" | "running" | "paused" | "break";

export type Durations = {
  focusSeconds: number;
  shortBreakSeconds: number;
  longBreakSeconds: number;
  pomodorosUntilLongBreak: number;
};

interface TimerState {
  status: TimerStatus;
  mode: TimerMode;
  secondsLeft: number;
  focusSeconds: number;
  shortBreakSeconds: number;
  longBreakSeconds: number;
  pomodorosUntilLongBreak: number;
  blockFocusSeconds: number;
  pomodorosCompleted: number;
  activeTaskId: string | null;
  /** Timestamp (ms) of the last tick — used for recovery after page refresh */
  lastTickAt: number | null;
  dataSource: PomodoroDataSource;
  pendingRecords: PendingPomodoroRecord[];
  pendingMarks: string[];
  setDataSource: (next: PomodoroDataSource) => void;
  /** Retry all queued writes against the current data source. */
  flushPending: () => Promise<void>;
  start: () => void;
  pause: () => void;
  resume: () => void;
  skip: (completed?: boolean) => Promise<void>;
  reset: () => void;
  setActiveTask: (taskId: string | null) => void;
  setDurations: (d: Partial<Durations>) => void;
  tick: () => void;
}

const initialTimerFields = {
  status: "idle" as const,
  mode: "focus" as const,
  secondsLeft: FOCUS_DURATION,
  focusSeconds: FOCUS_DURATION,
  shortBreakSeconds: SHORT_BREAK,
  longBreakSeconds: LONG_BREAK,
  pomodorosUntilLongBreak: POMODOROS_UNTIL_LONG_BREAK,
  blockFocusSeconds: FOCUS_DURATION,
  pomodorosCompleted: 0,
  activeTaskId: null as string | null,
  lastTickAt: null as number | null,
  dataSource: initialPomodoroDataSource(),
  pendingRecords: [] as PendingPomodoroRecord[],
  pendingMarks: [] as string[],
};

/** Resume a running timer after persist hydration or page refresh. */
export function recoverRunningTimerAfterHydration(
  state: Pick<TimerState, "status" | "secondsLeft" | "lastTickAt">,
) {
  if (state.status !== "running") return;

  let secondsLeft = state.secondsLeft;
  if (state.lastTickAt != null) {
    const elapsed = Math.floor((Date.now() - state.lastTickAt) / 1000);
    secondsLeft = Math.max(0, state.secondsLeft - elapsed);
  }

  if (secondsLeft <= 0) {
    useTimerStore.setState({ secondsLeft: 0, lastTickAt: null });
    setTimeout(() => {
      void useTimerStore.getState().skip(true);
    }, 0);
    return;
  }

  useTimerStore.setState({
    secondsLeft,
    lastTickAt: Date.now(),
  });
}

const playBeep = () => {
  try {
    const context = new window.AudioContext();
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.type = "sine";
    oscillator.frequency.value = 880;
    gain.gain.setValueAtTime(0.1, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.01, context.currentTime + 0.5);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.5);
  } catch (e) {
    console.warn("Audio play failed", e);
  }
};

const sendNotification = (title: string, body: string) => {
  if (Notification.permission === "granted") {
    void new Notification(title, { body, icon: "/icons/icon-192.png" });
  } else if (Notification.permission !== "denied") {
    void Notification.requestPermission().then((permission) => {
      if (permission === "granted") {
        void new Notification(title, { body, icon: "/icons/icon-192.png" });
      }
    });
  }
};

const PENDING_RETRY_DELAY_MS = 5000;

export const useTimerStore = create<TimerState>()(
  persist(
    (set, get) => {
      let flushPromise: Promise<void> | null = null;
      let retryTimer: ReturnType<typeof setTimeout> | null = null;

      function schedulePendingRetry() {
        if (retryTimer !== null) return;
        retryTimer = setTimeout(() => {
          retryTimer = null;
          void flushPendingWrites();
        }, PENDING_RETRY_DELAY_MS);
      }

      async function flushPendingWrites(): Promise<void> {
        if (flushPromise) return flushPromise;
        const { dataSource, pendingRecords, pendingMarks } = get();
        if (pendingRecords.length === 0 && pendingMarks.length === 0) {
          if (retryTimer !== null) {
            clearTimeout(retryTimer);
            retryTimer = null;
          }
          return;
        }
        if (dataSource === "unknown") return;

        flushPromise = (async () => {
          try {
            const settled = await Promise.allSettled([
              ...pendingRecords.map((r) =>
                recordCompletedPomodoro(dataSource, r.taskId, r.data),
              ),
              ...pendingMarks.map((id) => markTaskInProgress(dataSource, id)),
            ]);
            const resultAt = (index: number): PomodoroWriteResult => {
              const result = settled[index];
              return result.status === "fulfilled" ? result.value : "failed";
            };
            const failedRecords = pendingRecords.filter(
              (_, i) => resultAt(i) !== "recorded",
            );
            const failedMarks = pendingMarks.filter(
              (_, i) => resultAt(pendingRecords.length + i) !== "recorded",
            );
            set((s) => ({
              pendingRecords: [
                ...failedRecords,
                ...s.pendingRecords.slice(pendingRecords.length),
              ],
              pendingMarks: [
                ...failedMarks,
                ...s.pendingMarks.slice(pendingMarks.length),
              ],
            }));
            if (failedRecords.length > 0 || failedMarks.length > 0) {
              schedulePendingRetry();
            } else if (retryTimer !== null) {
              clearTimeout(retryTimer);
              retryTimer = null;
            }
          } finally {
            flushPromise = null;
          }
        })();
        return flushPromise;
      }

      return {
      ...initialTimerFields,
      start: () => {
        if (get().status !== "idle") return;
        set({
          status: "running",
          lastTickAt: Date.now(),
          blockFocusSeconds: get().focusSeconds,
        });
        const { activeTaskId, dataSource } = get();
        if (activeTaskId) {
          void markTaskInProgress(dataSource, activeTaskId).then((result) => {
            if (result !== "recorded") {
              set((s) => ({ pendingMarks: [...s.pendingMarks, activeTaskId] }));
              if (get().dataSource !== "unknown") schedulePendingRetry();
            }
          });
        }
      },
      pause: () => {
        if (get().status !== "running") return;
        set({ status: "paused" });
      },
      resume: () => {
        if (get().status !== "paused") return;
        set({ status: "running", lastTickAt: Date.now() });
      },
      tick: () => {
        const { status, secondsLeft, lastTickAt } = get();
        if (status !== "running") return;

        // Elapsed-time based: a throttled background interval must not stretch
        // the block. lastTickAt is stamped on start/resume/every tick.
        const now = Date.now();
        const elapsed =
          lastTickAt != null
            ? Math.max(1, Math.floor((now - lastTickAt) / 1000))
            : 1;
        const next = secondsLeft - elapsed;
        if (next <= 0) {
          void get().skip(true);
        } else {
          set({ secondsLeft: next, lastTickAt: now });
        }
      },
      skip: async (completed = false) => {
        const {
          mode,
          pomodorosCompleted,
          activeTaskId,
          secondsLeft,
          blockFocusSeconds,
        } = get();

        playBeep();

        if (mode === "focus") {
          sendNotification(
            completed ? "Focus Complete!" : "Pomodoro skipped",
            completed ? "Time for a break." : "Stopped before completion.",
          );
          if (completed) {
            // Math.max guards legacy in-flight timers whose persisted
            // blockFocusSeconds predates a longer block (secondsLeft can exceed it).
            const elapsedSeconds = Math.max(0, blockFocusSeconds - secondsLeft);
            const data = {
              startedAt: Date.now() - elapsedSeconds * 1000,
              durationSeconds: elapsedSeconds,
            };
            const result = await recordCompletedPomodoro(
              get().dataSource,
              activeTaskId,
              data,
            );
            if (result !== "recorded") {
              set((s) => ({
                pendingRecords: [...s.pendingRecords, { taskId: activeTaskId, data }],
              }));
              if (get().dataSource !== "unknown") schedulePendingRetry();
            }
          }

          const nextCompleted = completed ? pomodorosCompleted + 1 : pomodorosCompleted;
          const isLongBreak =
            completed &&
            nextCompleted > 0 &&
            nextCompleted % get().pomodorosUntilLongBreak === 0;
          set({
            pomodorosCompleted: nextCompleted,
            mode: isLongBreak ? "long_break" : "short_break",
            secondsLeft: isLongBreak
              ? get().longBreakSeconds
              : get().shortBreakSeconds,
            status: "idle",
            lastTickAt: null,
          });
        } else {
          sendNotification("Break Over!", "Ready to focus again?");
          set({
            mode: "focus",
            secondsLeft: get().focusSeconds,
            status: "idle",
            lastTickAt: null,
          });
        }
      },
      reset: () => {
        const s = get();
        set({
          status: "idle",
          secondsLeft: durationForMode(s.mode, s),
          lastTickAt: null,
        });
      },
      setDataSource: (next) => {
        set({ dataSource: next });
        if (next === "unknown") return;
        void flushPendingWrites();
      },
      flushPending: () => flushPendingWrites(),
      setActiveTask: (taskId) => {
        set({ activeTaskId: taskId });
      },
      setDurations: (d) => {
        const seconds = (v: number | undefined, min: number) =>
          v === undefined ? undefined : Math.max(min, Math.round(v));
        set((s) => ({
          focusSeconds: seconds(d.focusSeconds, 60) ?? s.focusSeconds,
          shortBreakSeconds:
            seconds(d.shortBreakSeconds, 60) ?? s.shortBreakSeconds,
          longBreakSeconds:
            seconds(d.longBreakSeconds, 60) ?? s.longBreakSeconds,
          pomodorosUntilLongBreak:
            d.pomodorosUntilLongBreak === undefined
              ? s.pomodorosUntilLongBreak
              : Math.min(
                  12,
                  Math.max(1, Math.round(d.pomodorosUntilLongBreak)),
                ),
        }));
        const s = get();
        if (s.status === "idle") {
          // shortcut: while running, new durations apply from the next block; never mid-pomodoro.
          set({ secondsLeft: durationForMode(s.mode, s) });
        }
      },
      };
    },
    {
      name: "pomotask-timer",
      partialize: (state) => ({
        status: state.status,
        mode: state.mode,
        secondsLeft: state.secondsLeft,
        focusSeconds: state.focusSeconds,
        shortBreakSeconds: state.shortBreakSeconds,
        longBreakSeconds: state.longBreakSeconds,
        pomodorosUntilLongBreak: state.pomodorosUntilLongBreak,
        blockFocusSeconds: state.blockFocusSeconds,
        pomodorosCompleted: state.pomodorosCompleted,
        activeTaskId: state.activeTaskId,
        lastTickAt: state.lastTickAt,
        dataSource: state.dataSource,
        pendingRecords: state.pendingRecords,
        pendingMarks: state.pendingMarks,
      }),
    },
  ),
);

useTimerStore.persist.onFinishHydration(() => {
  recoverRunningTimerAfterHydration(useTimerStore.getState());
  void useTimerStore.getState().flushPending();
});

// Rehydration can finish synchronously before the listener above is registered.
if (useTimerStore.persist.hasHydrated()) {
  recoverRunningTimerAfterHydration(useTimerStore.getState());
  void useTimerStore.getState().flushPending();
}
