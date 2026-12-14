import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useQuery as useConvexQuery } from "convex/react";
import { api } from "../../convex/_generated/api";
import { getAllFocusSessions } from "@/db/sessions";
import { useDataSource } from "@/hooks/useDataSource";
import { queryKeys } from "@/lib/queryKeys";
import {
  computeFocusStreakDays,
  formatTotalFocusedDuration,
  sumFocusDurationSeconds,
} from "@/lib/focusStats";
import type { PomodoroSession } from "@/types";

export function useFocusStats() {
  const source = useDataSource();
  const dexieQuery = useQuery({
    queryKey: queryKeys.sessions.all,
    queryFn: getAllFocusSessions,
    enabled: source !== "convex",
  });
  const convexSessions = useConvexQuery(
    api.tasks.listFocusSessions,
    source === "convex" ? {} : "skip",
  );

  const sessions: PomodoroSession[] = useMemo(() => {
    if (source === "convex") {
      return (convexSessions ?? []).map((s) => ({
        id: s._id,
        taskId: s.taskId ?? null,
        startedAt: s.startedAt,
        completedAt: s.completedAt ?? 0,
        type: s.type,
        durationSeconds: s.durationSeconds,
      }));
    }
    return dexieQuery.data ?? [];
  }, [source, convexSessions, dexieQuery.data]);

  const { streakDays, totalFocusedLabel } = useMemo(() => {
    const totalSeconds = sumFocusDurationSeconds(sessions);
    return {
      streakDays: computeFocusStreakDays(sessions),
      totalFocusedLabel: formatTotalFocusedDuration(totalSeconds),
    };
  }, [sessions]);

  return {
    streakDays,
    totalFocusedLabel,
    isLoading:
      source === "convex" ? convexSessions === undefined : dexieQuery.isLoading,
  };
}
