import "server-only";

/**
 * Local review sign-in, for running the app on localhost without Google
 * OAuth credentials. Off unless NODE_ENV is development and DEV_LOGIN=1, and
 * the accounts it signs in as come from .env.local (DEV_LOGIN_ADMIN,
 * DEV_LOGIN_BUYER). Those accounts still go through the normal access policy.
 */
export function devLoginEnabled(): boolean {
  return process.env.NODE_ENV === "development" && process.env.DEV_LOGIN === "1";
}

export function devLoginEmail(as: string | null): string | null {
  const v = as === "admin" ? process.env.DEV_LOGIN_ADMIN : as === "buyer" ? process.env.DEV_LOGIN_BUYER : undefined;
  return v?.trim().toLowerCase() || null;
}
