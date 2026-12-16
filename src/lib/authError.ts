/** Map raw Convex Auth errors to short, human messages. Never render stacks. */
export function authErrorMessage(err: unknown, flow: "signIn" | "signUp"): string {
  const raw = err instanceof Error ? err.message : String(err);
  if (raw.includes("InvalidAccountId") || raw.includes("Invalid credentials")) {
    return "No account found with that email. Create one to get started.";
  }
  if (raw.includes("InvalidSecret")) {
    return "Wrong password. Try again or reset it.";
  }
  if (raw.includes("TooManyFailedAttempts")) {
    return "Too many failed attempts. Try again later.";
  }
  if (raw.includes("already exists") || raw.includes("duplicate")) {
    return "An account with that email already exists. Sign in instead.";
  }
  if (raw.includes("Failed to fetch") || raw.includes("network")) {
    return "Cannot reach the server. Check your connection.";
  }
  console.error("Unhandled auth error:", err);
  return flow === "signIn"
    ? "Could not sign in. Please try again."
    : "Could not create the account. Please try again.";
}
