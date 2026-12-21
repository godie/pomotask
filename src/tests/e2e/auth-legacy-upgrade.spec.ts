import { test, expect } from "@playwright/test";

// End-to-end check for the legacy Scrypt -> PBKDF2 password hash upgrade.
// The runner (scripts/e2e-legacy-auth-upgrade.mjs) starts an isolated local
// Convex deployment, seeds a real Scrypt account, runs this spec, and then
// verifies the stored hash was replaced with PBKDF2. Local Scrypt verification
// fits inside Convex's 1s mutation limit; the cloud dev deployment does not.
test.skip(
  !process.env.E2E_LEGACY_AUTH,
  "E2E_LEGACY_AUTH=1 required (run pnpm test:e2e:auth-upgrade)",
);

function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) {
    throw new Error(`${name} is required`);
  }
  return value;
}

test.describe("Legacy Scrypt password upgrade on local Convex", () => {
  test("signs in with a legacy Scrypt hash", async ({ page }) => {
    const email = requiredEnv("E2E_LEGACY_EMAIL");
    const password = requiredEnv("E2E_LEGACY_PASSWORD");

    await page.goto("/auth");
    await page.getByRole("button", { name: "Sign in" }).click();
    await expect(
      page.getByRole("heading", { name: "Sign In" }),
    ).toBeVisible();

    await page.getByLabel("Email").fill(email);
    await page.getByLabel("Password").fill(password);
    await page.getByRole("button", { name: "Sign In" }).click();

    await expect(page).toHaveURL("/");
    await expect(page.getByRole("button", { name: "Sign Out" })).toBeVisible();
  });
});
