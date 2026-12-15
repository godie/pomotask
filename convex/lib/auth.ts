export async function requireUserId(ctx: {
  auth: { getUserIdentity: () => Promise<{ subject: string } | null> };
}): Promise<string> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) throw new Error("Not authenticated");
  return identity.subject;
}

export function isOwnedBy(
  ownerUserId: string | undefined,
  userId: string,
): boolean {
  return Boolean(ownerUserId) && String(ownerUserId) === String(userId);
}
