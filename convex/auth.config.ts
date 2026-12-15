// convex/auth.config.ts
// Self-issued Convex Auth tokens (issuer = this deployment's site URL).
// Without this entry the backend rejects every session token with
// "No auth provider found matching the given token".
export default {
  providers: [
    {
      domain: process.env.CONVEX_SITE_URL,
      applicationID: "convex",
    },
  ],
};
