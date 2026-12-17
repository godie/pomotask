import { describe, it, expect, vi, beforeEach } from "vitest";
import type { ConvexCredentialsConfig } from "@convex-dev/auth/server";

type ProviderWithOptions = ConvexCredentialsConfig & {
  options?: Partial<ConvexCredentialsConfig>;
};

const convexAuthMock = vi.fn((_config: { providers: unknown[] }) => ({
  auth: {},
  signIn: {},
  signOut: {},
  store: {},
  isAuthenticated: {},
}));

vi.mock("@convex-dev/auth/server", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    convexAuth: convexAuthMock,
  };
});

async function loadMaterializedPasswordProvider(): Promise<ConvexCredentialsConfig> {
  convexAuthMock.mockClear();
  vi.resetModules();
  await import("../../../convex/auth");
  if (convexAuthMock.mock.calls.length === 0) {
    throw new Error("convexAuth was not called");
  }
  const [config] = convexAuthMock.mock.calls[0];
  const raw = config.providers.find((p) => {
    const candidate = p as ProviderWithOptions;
    return candidate.options?.id === "password" || candidate.id === "password";
  }) as ProviderWithOptions | undefined;
  if (!raw) {
    throw new Error("password provider not found in convexAuth config");
  }
  // Mirror @convex-dev/auth providerDefaults merge(provider, provider.options)
  return {
    ...raw,
    ...raw.options,
  };
}

function makeActionCtx(mutationResult: unknown) {
  return {
    runMutation: vi.fn().mockResolvedValue(mutationResult),
  } as never;
}

describe("convex/auth Password provider error normalization", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("normalizes InvalidAccountId to Invalid credentials during signIn", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx("InvalidAccountId");

    await expect(
      provider.authorize(
        { flow: "signIn", email: "missing@example.com", password: "password123" },
        ctx,
      ),
    ).rejects.toThrow("Invalid credentials");
  });

  it("normalizes InvalidSecret to Invalid credentials during signIn", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx("InvalidSecret");

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "wrong-password" },
        ctx,
      ),
    ).rejects.toThrow("Invalid credentials");
  });

  it("normalizes TooManyFailedAttempts to Invalid credentials during signIn", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx("TooManyFailedAttempts");

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "wrong-password" },
        ctx,
      ),
    ).rejects.toThrow("Invalid credentials");
  });

  it("returns userId when signIn credentials are valid", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx({
      account: { _id: "acc_1", emailVerified: true },
      user: { _id: "user_1" },
    });

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "correct-password" },
        ctx,
      ),
    ).resolves.toEqual({ userId: "user_1" });
  });

  it("does not rewrite non-signIn errors", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = {
      runMutation: vi
        .fn()
        .mockRejectedValue(new Error("Account already exists")),
    } as never;

    await expect(
      provider.authorize(
        { flow: "signUp", email: "user@example.com", password: "password123" },
        ctx,
      ),
    ).rejects.toThrow("Account already exists");
  });
});
