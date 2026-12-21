import Google from "@auth/core/providers/google";
import { Password } from "@convex-dev/auth/providers/Password";
import { convexAuth, type ConvexCredentialsConfig } from "@convex-dev/auth/server";
import {
  hashPasswordSecret,
  verifyPasswordSecret,
} from "./lib/passwordCrypto";

type PasswordProviderWithOptions = ConvexCredentialsConfig & {
  options?: Partial<ConvexCredentialsConfig>;
};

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
    try {
      return await originalAuthorize(params, ctx);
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