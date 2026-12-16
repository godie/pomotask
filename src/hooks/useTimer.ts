import { useTimerStore } from "@/stores/timerStore";

type TimerState = ReturnType<typeof useTimerStore.getState>;

const selectAll = (state: TimerState) => state;

export function useTimer(): TimerState;
export function useTimer<T>(selector: (state: TimerState) => T): T;
export function useTimer<T>(selector?: (state: TimerState) => T) {
  return useTimerStore(
    (selector ?? selectAll) as (state: TimerState) => T | TimerState,
  );
}
