import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function source(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

describe("layer import boundaries", () => {
  it("keeps the pomodoro recorder free of direct Dexie and Convex imports", () => {
    const code = source("src/lib/pomodoroRecorder.ts");
    expect(code).not.toMatch(/from ["']@\/db\//);
    expect(code).not.toMatch(/from ["']@\/lib\/convex["']/);
    expect(code).not.toMatch(/from ["'][^"']*_generated\//);
  });

  it("documents the allowed import matrix in AGENTS.md", () => {
    const doc = source("AGENTS.md");
    expect(doc).toContain("## Import boundaries");
    expect(doc).toContain("src/components/");
    expect(doc).toContain("src/lib/");
    expect(doc).toContain("convex/");
  });
});
