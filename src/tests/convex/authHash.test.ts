import { describe, it, expect, vi } from "vitest";

vi.mock("convex/server", async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    query: vi.fn((config: any) => config),
    mutation: vi.fn((config: any) => config),
    queryGeneric: vi.fn((config: any) => config),
    mutationGeneric: vi.fn((config: any) => config),
    actionGeneric: vi.fn((config: any) => config),
    httpActionGeneric: vi.fn((config: any) => config),
    internalQueryGeneric: vi.fn((config: any) => config),
    internalMutationGeneric: vi.fn((config: any) => config),
    internalMutation: vi.fn((config: any) => config),
    internalActionGeneric: vi.fn((config: any) => config),
  };
});

import { getPasswordHash } from "../../../convex/authHash";

const handlerOf = (fn: unknown) =>
  (
    fn as {
      handler: (
        ctx: never,
        args: { email: string },
      ) => Promise<string | null>;
    }
  ).handler;
const getPasswordHashHandler = handlerOf(getPasswordHash);

function makeQueryCtx(account: { secret?: string } | null) {
  return {
    db: {
      query: vi.fn().mockReturnValue({
        withIndex: vi.fn().mockReturnValue({
          unique: vi.fn().mockResolvedValue(account),
        }),
      }),
    },
  };
}

describe("convex/authHash", () => {
  it("returns the stored password hash for the email", async () => {
    const ctx = makeQueryCtx({ secret: "salt:hash" });

    await expect(
      getPasswordHashHandler(ctx as never, { email: "user@example.com" }),
    ).resolves.toBe("salt:hash");
  });

  it("returns null when the account does not exist", async () => {
    const ctx = makeQueryCtx(null);

    await expect(
      getPasswordHashHandler(ctx as never, {
        email: "missing@example.com",
      }),
    ).resolves.toBeNull();
  });
});
