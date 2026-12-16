import { useShallow } from "zustand/react/shallow";
import { useTimerStore } from "@/stores/timerStore";
import { formatTime } from "@/lib/utils";

export function HeaderMiniTimer() {
  const { status, mode, secondsLeft } = useTimerStore(
    useShallow((s) => ({
      status: s.status,
      mode: s.mode,
      secondsLeft: s.secondsLeft,
    })),
  );

  if (status !== "running") return null;

  return (
    <div className="hidden sm:flex items-center gap-3 bg-primary/10 border border-primary/30 px-4 py-1.5 rounded-full animate-pulse shadow-[0_0_10px_rgba(255,45,120,0.2)]">
      <div className="w-2 h-2 rounded-full bg-primary" />
      <span className="font-label text-xs font-bold text-primary">
        {mode.toUpperCase()}: {formatTime(secondsLeft)}
      </span>
    </div>
  );
}
