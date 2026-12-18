import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

function read(relativePath: string): string {
  return readFileSync(resolve(process.cwd(), relativePath), "utf8");
}

describe("Convex static analysis", () => {
  it("has a dedicated strict tsconfig", () => {
    const config = JSON.parse(read("tsconfig.convex.json"));
    expect(config.compilerOptions.strict).toBe(true);
    expect(config.include).toContain("convex/**/*.ts");
  });

  it("does not ignore convex in ESLint", () => {
    const eslint = read("eslint.config.js");
    expect(eslint).not.toContain("'convex/**/*'");
  });

  it("enforces promise safety rules", () => {
    const eslint = read("eslint.config.js");
    expect(eslint).toMatch(/['"]@typescript-eslint\/no-floating-promises['"]:\s*['"]error['"]/);
    expect(eslint).toMatch(/['"]@typescript-eslint\/no-misused-promises['"]:\s*['"]error['"]/);
  });
});
