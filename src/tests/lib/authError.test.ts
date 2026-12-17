import { describe, it, expect, vi, afterEach } from "vitest";
import { authErrorMessage } from "@/lib/authError";

afterEach(() => vi.restoreAllMocks());

describe("authErrorMessage", () => {
  it("returns the same generic message for InvalidAccountId, InvalidSecret, and Invalid credentials", () => {
    const unknownAccountMsg = authErrorMessage(
      new Error("[CONVEX A(auth:signIn)] InvalidAccountId at retrieveAccount"),
      "signIn",
    );
    const wrongPasswordMsg = authErrorMessage(
      new Error("[CONVEX A(auth:signIn)] InvalidSecret at retrieveAccount"),
      "signIn",
    );
    const invalidCredentialsMsg = authErrorMessage(
      new Error("[CONVEX A(auth:signIn)] Invalid credentials"),
      "signIn",
    );

    expect(unknownAccountMsg).toBe("Invalid email or password.");
    expect(wrongPasswordMsg).toBe("Invalid email or password.");
    expect(invalidCredentialsMsg).toBe("Invalid email or password.");
    expect(unknownAccountMsg).toBe(wrongPasswordMsg);
  });

  it("preserves rate-limiting and network error messages", () => {
    expect(authErrorMessage(new Error("TooManyFailedAttempts"), "signIn")).toBe(
      "Too many failed attempts. Try again later.",
    );
    expect(authErrorMessage(new Error("Failed to fetch"), "signIn")).toBe(
      "Cannot reach the server. Check your connection.",
    );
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
