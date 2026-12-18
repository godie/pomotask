import { isConvexConfigured } from "@/lib/convex";

export type PomodoroDataSource = "dexie" | "convex" | "unknown";

/** Offline builds start on Dexie; configured builds wait for auth resolution. */
export function initialPomodoroDataSource(): PomodoroDataSource {
  return isConvexConfigured ? "unknown" : "dexie";
}
