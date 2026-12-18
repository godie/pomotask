import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(process.cwd(), "src");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    if (path.endsWith("routeTree.gen.ts")) return [];
    if (
      path.endsWith(".test.ts") ||
      path.endsWith(".test.tsx") ||
      path.endsWith(".spec.ts")
    )
      return [];
    return /\.(ts|tsx)$/.test(path) ? [path] : [];
  });
}

describe("type suppressions", () => {
  it("has no @ts-expect-error in production source", () => {
    const offenders = sourceFiles(ROOT).filter((path) =>
      readFileSync(path, "utf8").includes("@ts-expect-error"),
    );
    expect(offenders).toEqual([]);
  });
});
