import { getAuthUserId } from "@convex-dev/auth/server";
import type { Auth } from "convex/server";
import type { Id } from "../_generated/dataModel";

export async function getOptionalAuthUserId(ctx: {
  auth: Auth;
}): Promise<Id<"users"> | null> {
  return await getAuthUserId(ctx);
}

export async function requireAuthUserId(ctx: {
  auth: Auth;
}): Promise<Id<"users">> {
  const userId = await getOptionalAuthUserId(ctx);
  if (!userId) throw new Error("Not authenticated");
  return userId;
}

export function isOwnedBy(
  ownerUserId: Id<"users"> | string | undefined,
  userId: Id<"users"> | string,
): boolean {
  return Boolean(ownerUserId) && String(ownerUserId) === String(userId);
}
