import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const config = readFileSync(
  resolve(process.cwd(), "vitest.config.ts"),
  "utf8",
);

describe("coverage configuration", () => {
  it("includes the risky modules, not just timer and pomodoro", () => {
    for (const pattern of [
      "src/lib/**/*.ts",
      "src/hooks/**/*.ts",
      "src/stores/**/*.ts",
      "src/db/**/*.ts",
    ]) {
      expect(config).toContain(pattern);
    }
    expect(config).not.toContain("include: ['src/lib/pomodoro.ts'");
  });

  it("keeps enforced thresholds", () => {
    expect(config).toMatch(/lines:\s*\d+/);
    expect(config).toMatch(/branches:\s*\d+/);
    expect(config).toMatch(/functions:\s*\d+/);
    expect(config).toMatch(/statements:\s*\d+/);
  });
});
