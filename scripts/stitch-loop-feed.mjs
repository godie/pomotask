#!/usr/bin/env node
/**
 * Collect Pomotask product streams and send them to the Stitch Loop workspace.
 *
 * Usage:
 *   node scripts/stitch-loop-feed.mjs --dry-run   # validate payloads, send nothing
 *   node scripts/stitch-loop-feed.mjs            # send live context snapshots
 *   node scripts/stitch-loop-feed.mjs --stream ci # only one stream
 *
 * Streams: tasks, testing, ci. Requires `stitch` CLI + workspace bound in
 * .stitch.json (stitch config set workspace ...). No secrets are stored here.
 */
import { execFileSync } from "node:child_process";

const dryRun = process.argv.includes("--dry-run");
const streamArg = process.argv.find((a) => a.startsWith("--stream="))?.split("=")[1];
const PATH = `${process.env.HOME}/.nvm/versions/node/v24.18.0/bin:${process.env.PATH}`;

function run(cmd, args, { allowFailure = false } = {}) {
  try {
    return execFileSync(cmd, args, {
      encoding: "utf8",
      env: { ...process.env, PATH },
      stdio: ["ignore", "pipe", "pipe"],
      maxBuffer: 8 * 1024 * 1024,
    }).trim();
  } catch (e) {
    if (allowFailure) return "";
    throw new Error(`${cmd} ${args.join(" ")} failed: ${e.stderr || e.message}`);
  }
}

function ghJson(args) {
  return JSON.parse(run("gh", args));
}

function collectTasks() {
  // Public client query; no deploy key. Auth is required for pomotask lists.
  const raw = run("npx", ["convex", "run", "tasks:listAllPomotaskTasks", "{}"], {
    allowFailure: true,
  });
  let tasks = [];
  try {
    tasks = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(tasks)) tasks = [];
  } catch {
    tasks = [];
  }
  const byStatus = {};
  let estimated = 0;
  let real = 0;
  for (const t of tasks) {
    byStatus[t.status] = (byStatus[t.status] || 0) + 1;
    estimated += Number(t.estimatedPomodoros || 0);
    real += Number(t.realPomodoros || 0);
  }
  return {
    total: tasks.length,
    byStatus,
    estimatedPomodoros: estimated,
    realPomodoros: real,
    recent: tasks.slice(0, 20).map((t) => ({
      title: t.title,
      status: t.status,
      estimated: t.estimatedPomodoros,
      real: t.realPomodoros,
    })),
    note: raw ? undefined : "Convex query unavailable (offline or unauthenticated)",
  };
}

function collectTesting() {
  // Count test FILES on disk; test counts come from the CI Unit Tests job.
  const files = run("sh", [
    "-c",
    "find src/tests -type f \\( -name '*.test.ts' -o -name '*.test.tsx' -o -name '*.spec.ts' \\) | wc -l",
  ]);
  return {
    testFilesOnDisk: Number(files || 0),
    authoritativeResults: "CI job Unit Tests (pnpm test:run)",
    note: "Snapshot only; the full suite is not re-run by this feed.",
  };
}

function collectCi() {
  let runs = [];
  try {
    runs = ghJson([
      "run",
      "list",
      "--workflow",
      "CI/CD — Pomotask",
      "--limit",
      "5",
      "--json",
      "databaseId,event,status,conclusion,headBranch,headSha,createdAt",
    ]);
  } catch {
    runs = [];
  }
  const jobs = runs.length
    ? (() => {
        try {
          return JSON.parse(
            run("gh", ["run", "view", String(runs[0].databaseId), "--json", "jobs"]),
          ).jobs.map((j) => ({ name: j.name, conclusion: j.conclusion || j.status }));
        } catch {
          return [];
        }
      })()
    : [];
  return {
    productionUrl: "https://pomotask.pages.dev",
    latestRuns: runs.map((r) => ({
      id: r.databaseId,
      event: r.event,
      status: r.status,
      conclusion: r.conclusion,
      branch: r.headBranch,
      commit: String(r.headSha || "").slice(0, 7),
    })),
    latestJobs: jobs,
  };
}

const streams = {
  tasks: {
    dataSource: "pomotask convex tasks:listAllPomotaskTasks",
    description: "Pomotask project/task status and estimated vs real pomodoro counts (rolling snapshot)",
    data: collectTasks(),
    annotations: { project: "pomotask", stream: "tasks" },
  },
  testing: {
    dataSource: "pomotask vitest configuration",
    description: "Pomotask test-suite inventory snapshot; authoritative results live in CI Unit Tests job",
    data: collectTesting(),
    annotations: { project: "pomotask", stream: "testing" },
  },
  ci: {
    dataSource: "github actions CI/CD — Pomotask",
    description: "Latest Pomotask CI runs, job conclusions and production URL (rolling snapshot)",
    data: collectCi(),
    annotations: { project: "pomotask", stream: "ci", environment: "prod" },
  },
};

const selected = streamArg
  ? { [streamArg]: streams[streamArg] }
  : streams;
if (streamArg && !streams[streamArg]) {
  console.error(`Unknown stream: ${streamArg}. Use tasks|testing|ci`);
  process.exit(2);
}

for (const [name, stream] of Object.entries(selected)) {
  const payload = { resource: "context", body: stream };
  const args = [
    "create",
    "context",
    "--json",
    JSON.stringify(payload),
    ...(dryRun ? ["--dry-run"] : []),
  ];
  console.log(`[${name}] ${dryRun ? "dry-run" : "sending"} ${JSON.stringify(stream.data).slice(0, 200)}...`);
  const out = run("stitch", args, { allowFailure: !dryRun });
  console.log(out || `[${name}] sent (no output)`);
}
