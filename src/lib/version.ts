export type VersionStatus = "checking" | "latest" | "behind" | "unknown";

export function shortSha(sha: string): string {
  return sha.slice(0, 7);
}

export function versionStatus(
  current: string,
  latest: string | null,
): Exclude<VersionStatus, "checking"> {
  if (!latest) return "unknown";
  return latest === current ? "latest" : "behind";
}
