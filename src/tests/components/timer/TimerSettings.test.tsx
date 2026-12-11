import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { TimerSettings } from "@/components/timer/TimerSettings";
import { useTimerStore } from "@/stores/timerStore";

describe("TimerSettings", () => {
  it("writes minutes to the store as seconds", () => {
    render(<TimerSettings />);
    expect(screen.queryByLabelText(/focus/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /settings/i })); // form lives in a Dialog
    fireEvent.change(screen.getByLabelText(/focus/i), {
      target: { value: "50" },
    });
    fireEvent.click(screen.getByRole("button", { name: /save/i }));
    expect(useTimerStore.getState().focusSeconds).toBe(50 * 60);
  });
});
