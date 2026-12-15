import { test, expect } from "@playwright/test";

// Real auth round-trip against the Convex DEV deployment configured in
// .env.local (the deployment `pnpm dev` uses locally). This is the test
// that would have caught the production users-schema bug: Convex Auth
// creates the user row here, against a real schema.
//
// Run locally:  pnpm test:e2e:auth
// Skipped in every other context (offline specs cover the no-Convex path,
// and CI has no dev deployment configured — see issue #42).
test.skip(
  !process.env.E2E_AUTH,
  "E2E_AUTH=1 required (see pnpm test:e2e:auth)",
);

test.describe("Auth against Convex dev deployment", () => {
  test("signs up, signs out, and signs back in", async ({ page }) => {
    const email = `e2e-${String(Date.now())}-${String(Math.floor(Math.random() * 1_000_000))}@example.com`;
    const password = "e2e-password-123";

    // Sign up (the auth page opens in Create Account mode).
    await page.goto("/auth");
    await expect(page.getByRole("heading", { name: "Create Account" })).toBeVisible();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Create Account" }).click();

    // Authenticated: lands on home with Sign Out in the nav.
    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();

    // Sign out.
    await page.getByRole("button", { name: "Sign Out" }).click();
    await expect(page.getByRole("link", { name: "Sign In" })).toBeVisible();

    // Sign back in with the same credentials.
    await page.getByRole("link", { name: "Sign In" }).click();
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();
  });
});
