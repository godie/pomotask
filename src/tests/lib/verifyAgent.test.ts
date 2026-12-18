import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const script = readFileSync(
  resolve(process.cwd(), "scripts/verify-agent.mjs"),
  "utf8",
);

describe("verify-agent harness", () => {
  it("isolates port and artifacts per run", () => {
    expect(script).toContain("E2E_PORT");
    expect(script).toContain('"artifacts"');
    expect(script).toContain("verify-agent-");
    expect(script).toContain("process.pid");
  });

  it("emits deterministic evidence", () => {
    expect(script).toContain("summary.json");
    expect(script).toContain("exitCode");
    expect(script).toContain("headSha");
    expect(script).toContain("timestamp");
  });
});
