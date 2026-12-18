#!/usr/bin/env node
/**
 * Isolated verification harness for agent runs.
 *
 *   pnpm verify:agent --flow=offline   # Playwright offline-first specs
 *   pnpm verify:agent --flow=auth      # real Convex Auth dev flow
 *   pnpm verify:agent --flow=all       # both, sequentially
 *
 * Each run gets a free port and its own artifact directory, so two agents can
 * verify in parallel without colliding. Evidence: <flow>.log + summary.json.
 * Never point E2E_CONVEX_URL at a production deployment.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { join, resolve } from "node:path";

const root = resolve(process.cwd());
const flowArg =
  process.argv.find((a) => a.startsWith("--flow="))?.split("=")[1] ?? "offline";
const flows = flowArg === "all" ? ["offline", "auth"] : [flowArg];

if (flows.some((f) => !["offline", "auth"].includes(f))) {
  console.error("Unknown --flow. Use offline, auth or all.");
  process.exit(2);
}

function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 5173;
      server.close(() => resolvePort(port));
    });
  });
}

const port = await freePort();
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const dir = join(root, "artifacts", `verify-agent-${timestamp}-${process.pid}`);
mkdirSync(dir, { recursive: true });

const headSha = execFileSync("git", ["rev-parse", "HEAD"], {
  cwd: root,
  encoding: "utf8",
}).trim();

const commands = [];
let failed = false;

for (const flow of flows) {
  const script = flow === "auth" ? "test:e2e:auth" : "test:e2e";
  const env = { ...process.env, E2E_PORT: String(port) };
  const logPath = join(dir, `${flow}.log`);
  try {
    const out = execFileSync("pnpm", [script], {
      cwd: root,
      env,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    writeFileSync(logPath, out);
    commands.push({ flow, command: `pnpm ${script}`, exitCode: 0, log: logPath });
  } catch (e) {
    const error = e;
    writeFileSync(
      logPath,
      `${String(error.stdout ?? "")}\n${String(error.stderr ?? error.message)}`,
    );
    commands.push({
      flow,
      command: `pnpm ${script}`,
      exitCode: error.status ?? 1,
      log: logPath,
    });
    failed = true;
  }
}

const summary = {
  timestamp,
  headSha,
  port,
  flows,
  commands,
  artifacts: commands.map((c) => c.log),
  ok: !failed,
};
const summaryPath = join(dir, "summary.json");
writeFileSync(summaryPath, JSON.stringify(summary, null, 2));
console.log(`verify-agent: ${failed ? "FAILED" : "OK"} — ${summaryPath}`);
process.exit(failed ? 1 : 0);
