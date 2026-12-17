import { useQuery } from "@tanstack/react-query";
import { cn } from "@/lib/utils";
import { shortSha, versionStatus, type VersionStatus } from "@/lib/version";

const MAIN_HEAD_API =
  "https://api.github.com/repos/godie/pomotask/commits/main";

export function VersionIndicator({
  currentSha = __APP_COMMIT_SHA__,
}: {
  currentSha?: string;
}) {
  const query = useQuery({
    queryKey: ["main-head-sha", currentSha],
    queryFn: async (): Promise<{ sha: string }> => {
      const res = await fetch(MAIN_HEAD_API, {
        headers: { Accept: "application/vnd.github+json" },
      });
      if (!res.ok) throw new Error(`HTTP ${String(res.status)}`);
      return res.json() as Promise<{ sha: string }>;
    },
    retry: false,
    staleTime: 60_000,
  });

  const latestSha = query.data?.sha ?? null;
  let status: VersionStatus = "checking";
  if (query.isError) status = "unknown";
  if (query.isSuccess) status = versionStatus(currentSha, latestSha);

  const targetSha = latestSha ?? currentSha;
  const label =
    status === "behind"
      ? `${shortSha(currentSha)} · update available`
      : shortSha(currentSha);
  const title =
    status === "behind"
      ? `Deployed ${currentSha} — latest on main is ${latestSha ?? ""}. Click for the commit.`
      : status === "latest"
        ? `Latest version (${currentSha})`
        : `Version ${currentSha} (could not verify against GitHub)`;

  return (
    <a
      href={`https://github.com/godie/pomotask/commit/${targetSha}`}
      target="_blank"
      rel="noreferrer"
      title={title}
      aria-label={title}
      className="fixed right-3 bottom-20 z-40 flex items-center gap-1.5 rounded-full border border-outline/20 bg-surface/85 px-2.5 py-1 font-mono text-[11px] text-on_surface_variant shadow-lg backdrop-blur md:bottom-4"
    >
      <span
        className={cn(
          "h-1.5 w-1.5 rounded-full",
          status === "latest" && "bg-emerald-400",
          status === "behind" && "bg-amber-400",
          status === "checking" && "animate-pulse bg-zinc-400",
          status === "unknown" && "bg-zinc-500",
        )}
      />
      {label}
    </a>
  );
}
