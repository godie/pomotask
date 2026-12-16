import { describe, it, expect, vi, afterEach } from "vitest";
import { authErrorMessage } from "@/lib/authError";

afterEach(() => vi.restoreAllMocks());

describe("authErrorMessage", () => {
  it("maps InvalidAccountId to a friendly create-account hint", () => {
    expect(
      authErrorMessage(new Error("[CONVEX A(auth:signIn)] InvalidAccountId at retrieveAccount"), "signIn"),
    ).toBe("No account found with that email. Create one to get started.");
  });

  it("maps InvalidSecret and rate limiting", () => {
    expect(authErrorMessage(new Error("InvalidSecret"), "signIn")).toMatch(/wrong password/i);
    expect(authErrorMessage(new Error("TooManyFailedAttempts"), "signIn")).toMatch(/too many/i);
  });

  it("never leaks the raw stack for unknown errors", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const raw = "Server Error Uncaught Error: boom at node_modules/.pnpm/.../index.ts:416";
    const msg = authErrorMessage(new Error(raw), "signIn");
    expect(msg).not.toContain("node_modules");
    expect(msg).toBe("Could not sign in. Please try again.");
    expect(console.error).toHaveBeenCalled();
  });
});
