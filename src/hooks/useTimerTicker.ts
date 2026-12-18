import { useEffect } from "react";
import { useTimerStore } from "@/stores/timerStore";

/** Drives the timer from React so the interval is scoped to the mounted tree. */
export function useTimerTicker() {
  const status = useTimerStore((s) => s.status);
  const tick = useTimerStore((s) => s.tick);

  useEffect(() => {
    if (status !== "running") return;
    const id = setInterval(() => {
      tick();
    }, 1000);
    return () => {
      clearInterval(id);
    };
  }, [status, tick]);
}
