import { defineConfig, devices } from "@playwright/test";
import { readFileSync } from "node:fs";

const PORT = Number(process.env.E2E_PORT ?? "5173");

// Auth e2e (E2E_AUTH=1) runs against the Convex dev deployment from
// .env.local; every other spec stays offline with no Convex URL.
function localConvexUrl(): string {
  try {
    const match = readFileSync(".env.local", "utf8").match(
      /^VITE_CONVEX_URL=(.+)$/m,
    );
    return match?.[1]?.trim() ?? "";
  } catch {
    return "";
  }
}
const BASE_URL = `http://localhost:${String(PORT)}`;

export default defineConfig({
  testDir: "./src/tests/e2e",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: process.env.CI ? 1 : undefined,
  reporter: "html",
  timeout: 30_000,
  expect: {
    timeout: 10_000,
  },
  use: {
    baseURL: BASE_URL,
    trace: "on-first-retry",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    serviceWorkers: "block",
  },
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],
  webServer: {
    command: "pnpm dev --port " + String(PORT),
    url: BASE_URL,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
    // Force offline-first E2E by default: unset Convex URL even when a local
    // .env exists. E2E_AUTH=1 (pnpm test:e2e:auth) opts into the dev
    // deployment from .env.local; E2E_CONVEX_URL overrides explicitly.
    env: {
      ...process.env,
      VITE_CONVEX_URL:
        process.env.E2E_CONVEX_URL ??
        (process.env.E2E_AUTH ? localConvexUrl() : ""),
    },
  },
});
