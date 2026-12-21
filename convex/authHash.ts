import { v } from "convex/values";
import { internalQuery } from "./_generated/server";

export const getPasswordHash = internalQuery({
  args: { email: v.string() },
  handler: async (ctx, args) => {
    const account = await ctx.db
      .query("authAccounts")
      .withIndex("providerAndAccountId", (q) =>
        q.eq("provider", "password").eq("providerAccountId", args.email),
      )
      .unique();
    return account?.secret ?? null;
  },
});
