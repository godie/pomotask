import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const doc = readFileSync(
  resolve(process.cwd(), "docs/FUNCTION_MAP.md"),
  "utf8",
);

describe("FUNCTION_MAP", () => {
  it("documents the local entrypoints and verification oracles", () => {
    expect(doc).toContain("## Entrypoints");
    expect(doc).toContain("## Verification oracles");
    for (const command of [
      "pnpm dev",
      "pnpm codegen",
      "pnpm lint",
      "pnpm typecheck:convex",
      "pnpm doctor:react",
      "pnpm test:run",
      "pnpm test:e2e:auth",
      "pnpm build",
    ]) {
      expect(doc).toContain(command);
    }
  });

  it("never includes secret values", () => {
    expect(doc).not.toMatch(/gh[pousr]_[A-Za-z0-9]{20,}/);
    expect(doc).not.toMatch(/-----BEGIN/);
  });
});
