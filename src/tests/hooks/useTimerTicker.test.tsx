import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useTimerTicker } from "@/hooks/useTimerTicker";
import { useTimerStore } from "@/stores/timerStore";

beforeEach(() => {
  vi.useFakeTimers();
  useTimerStore.setState({
    status: "running",
    secondsLeft: 1500,
    lastTickAt: Date.now(),
  });
});

afterEach(() => vi.useRealTimers());

describe("useTimerTicker", () => {
  it("ticks while running and stops on unmount", () => {
    const { unmount } = renderHook(() => {
      useTimerTicker();
    });
    act(() => {
      vi.advanceTimersByTime(2000);
    });
    expect(useTimerStore.getState().secondsLeft).toBe(1498);
    unmount();
    act(() => {
      vi.advanceTimersByTime(3000);
    });
    expect(useTimerStore.getState().secondsLeft).toBe(1498);
  });
});
