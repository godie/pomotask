import { useShallow } from "zustand/react/shallow";
import { useTimerStore } from "@/stores/timerStore";
import { TimerRing } from "@/components/timer/TimerRing";
import { durationForMode } from "@/lib/pomodoro";
import { formatTime, cn } from "@/lib/utils";

const modeColors = {
  focus: "text-primary drop-shadow-[0_0_8px_rgba(255,45,120,0.6)]",
  short_break: "text-secondary drop-shadow-[0_0_8px_rgba(0,255,204,0.6)]",
  long_break: "text-tertiary drop-shadow-[0_0_8px_rgba(255,224,74,0.6)]",
};

export function TimerCountdown() {
  const {
    mode,
    secondsLeft,
    focusSeconds,
    shortBreakSeconds,
    longBreakSeconds,
  } = useTimerStore(
    useShallow((s) => ({
      mode: s.mode,
      secondsLeft: s.secondsLeft,
      focusSeconds: s.focusSeconds,
      shortBreakSeconds: s.shortBreakSeconds,
      longBreakSeconds: s.longBreakSeconds,
    })),
  );

  const totalDuration = durationForMode(mode, {
    focusSeconds,
    shortBreakSeconds,
    longBreakSeconds,
  });
  const progress = secondsLeft / totalDuration;

  return (
    <div className="relative group">
      <TimerRing progress={progress} mode={mode} />
      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="font-label text-sm uppercase tracking-widest text-on_surface_variant mb-2">
          {mode.replace("_", " ")}
        </span>
        <span
          className={cn(
            "font-headline text-5xl sm:text-6xl font-bold tracking-tighter tabular-nums",
            modeColors[mode],
          )}
        >
          {formatTime(secondsLeft)}
        </span>
      </div>
    </div>
  );
}
