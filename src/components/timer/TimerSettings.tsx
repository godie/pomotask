import { useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { useTimerStore } from "@/stores/timerStore";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/Dialog";

export function TimerSettings() {
  const [open, setOpen] = useState(false);
  const {
    focusSeconds,
    shortBreakSeconds,
    longBreakSeconds,
    pomodorosUntilLongBreak,
    setDurations,
  } = useTimerStore(
    useShallow((s) => ({
      focusSeconds: s.focusSeconds,
      shortBreakSeconds: s.shortBreakSeconds,
      longBreakSeconds: s.longBreakSeconds,
      pomodorosUntilLongBreak: s.pomodorosUntilLongBreak,
      setDurations: s.setDurations,
    })),
  );
  const [focus, setFocus] = useState(focusSeconds / 60);
  const [shortBreak, setShortBreak] = useState(shortBreakSeconds / 60);
  const [longBreak, setLongBreak] = useState(longBreakSeconds / 60);
  const [cycle, setCycle] = useState(pomodorosUntilLongBreak);

  const num = (
    label: string,
    value: number,
    set: (n: number) => void,
    max: number,
  ) => (
    <label className="flex items-center justify-between gap-3 text-sm">
      <span>{label}</span>
      <input
        type="number"
        min={1}
        max={max}
        value={value}
        onChange={(e) => {
          set(Number(e.target.value));
        }}
        aria-label={label}
        className="w-20 rounded-lg bg-surface_variant px-2 py-1 text-right"
      />
    </label>
  );

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setFocus(focusSeconds / 60);
          setShortBreak(shortBreakSeconds / 60);
          setLongBreak(longBreakSeconds / 60);
          setCycle(pomodorosUntilLongBreak);
          setOpen(true);
        }}
        className="rounded-xl border border-outline/20 px-4 py-2 text-sm font-bold text-on_surface_variant"
      >
        Settings
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle className="sr-only">Timer settings</DialogTitle>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              setDurations({
                focusSeconds: focus * 60,
                shortBreakSeconds: shortBreak * 60,
                longBreakSeconds: longBreak * 60,
                pomodorosUntilLongBreak: cycle,
              });
              setOpen(false);
            }}
          >
            <h3 className="text-xs font-label uppercase tracking-wider text-on_surface_variant">
              Timer settings (minutes)
            </h3>
            {num("Focus", focus, setFocus, 180)}
            {num("Short break", shortBreak, setShortBreak, 60)}
            {num("Long break", longBreak, setLongBreak, 120)}
            {num("Pomodoros until long break", cycle, setCycle, 12)}
            <button
              type="submit"
              className="w-full rounded-xl bg-primary px-4 py-2 text-sm font-bold text-on_primary"
            >
              Save
            </button>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
