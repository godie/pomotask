import Google from "@auth/core/providers/google";
import { Password } from "@convex-dev/auth/providers/Password";
import {
  convexAuth,
  modifyAccountCredentials,
  type ConvexCredentialsConfig,
} from "@convex-dev/auth/server";
import { internal } from "./_generated/api";
import {
  hashPasswordSecret,
  isPasswordHashCurrent,
  verifyPasswordSecret,
} from "./lib/passwordCrypto";

type PasswordProviderWithOptions = ConvexCredentialsConfig & {
  options?: Partial<ConvexCredentialsConfig>;
};

type AuthorizeCtx = Parameters<ConvexCredentialsConfig["authorize"]>[1];

async function upgradeLegacyPasswordHash(
  email: string,
  password: string,
  ctx: AuthorizeCtx,
): Promise<void> {
  try {
    const storedHash = await ctx.runQuery(internal.authHash.getPasswordHash, {
      email,
    });
    if (storedHash === null || isPasswordHashCurrent(storedHash)) {
      return;
    }
    await modifyAccountCredentials(ctx, {
      provider: "password",
      account: { id: email, secret: password },
    });
  } catch {
    // Best effort: never fail a valid sign-in because the hash upgrade failed.
  }
}

function createPasswordProvider(): ConvexCredentialsConfig {
  const defaults = Password() as PasswordProviderWithOptions;
  const legacyVerifySecret = defaults.options?.crypto?.verifySecret;
  const base = Password({
    crypto: {
      hashSecret: hashPasswordSecret,
      verifySecret: (password, storedHash) =>
        verifyPasswordSecret(password, storedHash, (secret, hash) =>
          legacyVerifySecret
            ? legacyVerifySecret(secret, hash)
            : Promise.resolve(false),
        ),
    },
  }) as PasswordProviderWithOptions;
  const originalAuthorize = base.options?.authorize ?? base.authorize;

  const authorize: ConvexCredentialsConfig["authorize"] = async (
    params,
    ctx,
  ) => {
    let result: Awaited<ReturnType<ConvexCredentialsConfig["authorize"]>>;
    try {
      result = await originalAuthorize(params, ctx);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      if (
        params.flow === "signIn" &&
        (message.includes("InvalidAccountId") ||
          message.includes("InvalidSecret") ||
          message.includes("TooManyFailedAttempts"))
      ) {
        throw new Error("Invalid credentials");
      }
      throw err;
    }

    if (
      result !== null &&
      params.flow === "signIn" &&
      typeof params.email === "string" &&
      typeof params.password === "string"
    ) {
      await upgradeLegacyPasswordHash(params.email, params.password, ctx);
    }
    return result;
  };

  return {
    ...base,
    authorize,
    ...(base.options ? { options: { ...base.options, authorize } } : {}),
  };
}

export const { auth, signIn, signOut, store, isAuthenticated } = convexAuth({
  providers: [Google, createPasswordProvider()],
});
