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

const LEGACY_HASH =
  "ae338e68a124805c29b8c29012d5f3de:4875972f831e7a02350e9c6ce0a0dba70f723c75273867f4cf464a433153756e2c2114b0d0c43f821b961f8f7322a6d19f0f11ddaf46ece424950c2fe8c19a47";
const CURRENT_HASH = `pbkdf2-sha256$600000$abcd$ef01`;
const SIGN_IN_SUCCESS = {
  account: { _id: "acc_1", emailVerified: true },
  user: { _id: "user_1" },
};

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

function makeActionCtx(mutationResult: unknown, queryResult: unknown = null) {
  return {
    runMutation: vi.fn().mockResolvedValue(mutationResult),
    runQuery: vi.fn().mockResolvedValue(queryResult),
  };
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
        ctx as never,
      ),
    ).rejects.toThrow("Invalid credentials");
  });

  it("normalizes InvalidSecret to Invalid credentials during signIn", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx("InvalidSecret");

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "wrong-password" },
        ctx as never,
      ),
    ).rejects.toThrow("Invalid credentials");
  });

  it("normalizes TooManyFailedAttempts to Invalid credentials during signIn", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx("TooManyFailedAttempts");

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "wrong-password" },
        ctx as never,
      ),
    ).rejects.toThrow("Invalid credentials");
  });

  it("returns userId when signIn credentials are valid", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx(SIGN_IN_SUCCESS, CURRENT_HASH);

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "correct-password" },
        ctx as never,
      ),
    ).resolves.toEqual({ userId: "user_1" });
  });

  it("upgrades a legacy Scrypt hash to PBKDF2 after a successful signIn", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx(SIGN_IN_SUCCESS, LEGACY_HASH);

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "correct-password" },
        ctx as never,
      ),
    ).resolves.toEqual({ userId: "user_1" });

    expect(ctx.runQuery).toHaveBeenCalledTimes(1);
    expect(ctx.runMutation).toHaveBeenCalledTimes(2);
    expect(ctx.runMutation).toHaveBeenNthCalledWith(2, "auth:store", {
      args: {
        type: "modifyAccount",
        provider: "password",
        account: { id: "user@example.com", secret: "correct-password" },
      },
    });
  });

  it("does not rehash when the stored hash is already PBKDF2", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx(SIGN_IN_SUCCESS, CURRENT_HASH);

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "correct-password" },
        ctx as never,
      ),
    ).resolves.toEqual({ userId: "user_1" });

    expect(ctx.runMutation).toHaveBeenCalledTimes(1);
  });

  it("does not rehash when signIn fails", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx("InvalidSecret", LEGACY_HASH);

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "wrong-password" },
        ctx as never,
      ),
    ).rejects.toThrow("Invalid credentials");

    expect(ctx.runQuery).not.toHaveBeenCalled();
    expect(ctx.runMutation).toHaveBeenCalledTimes(1);
  });

  it("keeps signIn successful when the rehash fails", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx(SIGN_IN_SUCCESS, LEGACY_HASH);
    ctx.runMutation
      .mockResolvedValueOnce(SIGN_IN_SUCCESS)
      .mockRejectedValueOnce(new Error("rehash timed out"));

    await expect(
      provider.authorize(
        { flow: "signIn", email: "user@example.com", password: "correct-password" },
        ctx as never,
      ),
    ).resolves.toEqual({ userId: "user_1" });
  });

  it("does not rehash during signUp", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = makeActionCtx(SIGN_IN_SUCCESS, LEGACY_HASH);

    await expect(
      provider.authorize(
        { flow: "signUp", email: "new@example.com", password: "password123" },
        ctx as never,
      ),
    ).resolves.toEqual({ userId: "user_1" });

    expect(ctx.runQuery).not.toHaveBeenCalled();
    expect(ctx.runMutation).toHaveBeenCalledTimes(1);
  });

  it(
    "still verifies legacy Scrypt password hashes",
    async () => {
      const provider = await loadMaterializedPasswordProvider();

      await expect(
        provider.crypto?.verifySecret("e2e-password-123", LEGACY_HASH),
      ).resolves.toBe(true);
      await expect(
        provider.crypto?.verifySecret("wrong-password", LEGACY_HASH),
      ).resolves.toBe(false);
    },
    30_000,
  );

  it("does not rewrite non-signIn errors", async () => {
    const provider = await loadMaterializedPasswordProvider();
    const ctx = {
      runMutation: vi
        .fn()
        .mockRejectedValue(new Error("Account already exists")),
      runQuery: vi.fn(),
    };

    await expect(
      provider.authorize(
        { flow: "signUp", email: "user@example.com", password: "password123" },
        ctx as never,
      ),
    ).rejects.toThrow("Account already exists");
  });
});
