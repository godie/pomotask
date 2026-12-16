import { query } from "./_generated/server";
import { getOptionalAuthUserId } from "./lib/auth";

/**
 * Returns the current authenticated user's canonical ID (`Id<"users">`).
 * Returns null when the user is not authenticated.
 */
export const getCurrentUserId = query({
  handler: async (ctx) => {
    return await getOptionalAuthUserId(ctx);
  },
});
