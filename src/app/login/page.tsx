import Image from "next/image";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { env } from "@/lib/server/env";
import { devLoginEnabled } from "@/lib/server/dev-login";
import { safeReturnTo } from "@/lib/shared/auth-links";
import { GoogleSignIn } from "@/components/auth/google-sign-in";
import { PasswordSignIn } from "@/components/auth/password-sign-in";
import { ThemeToggle } from "@/components/theme/theme-toggle";

export const metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  not_authorized: "This account doesn't have access yet. Your Ethara contact can approve it.",
  disabled: "Your access has been disabled.",
  unverified: "Google didn't confirm this email address as verified.",
  verification: "We couldn't verify the response from Google. Try again.",
  expired: "The sign-in attempt expired. Try again.",
  cancelled: "Sign-in was cancelled.",
  rate_limited: "Too many attempts. Wait a few minutes and try again.",
  not_configured: "Google sign-in isn't configured on this server (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET).",
};

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 0 1 9.5 24c0-1.59.28-3.14.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.87.92 7.53 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const returnTo = safeReturnTo(typeof sp.returnTo === "string" ? sp.returnTo : null, "/catalogue");
  // Already signed in: carry on to whatever was requested.
  if (await getCurrentUser()) redirect(returnTo);
  const error = typeof sp.error === "string" ? (ERRORS[sp.error] ?? "Sign-in failed. Try again.") : null;
  const signedOut = sp.signed_out === "1";
  const dev = devLoginEnabled();
  const devHref = (as: string) => `/api/dev/login?as=${as}&returnTo=${encodeURIComponent(returnTo)}`;

  return (
    <div className="relative flex min-h-screen items-center justify-center bg-white px-6 py-12">
      <ThemeToggle className="absolute right-5 top-5" />
      <div className="w-full max-w-sm">
        <Link href="/catalogue" aria-label="Ethara.AI catalogue" className="mb-10 inline-block">
          <Image src="/brand/ethara-logo-dark.png" alt="Ethara.AI" width={1200} height={384} className="h-8 w-auto dark:hidden" priority />
          <Image src="/brand/ethara-logo-light.png" alt="Ethara.AI" width={883} height={282} className="hidden h-8 w-auto dark:block" />
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight text-ink-950">Sign in</h1>

        {error && (
          <div className="mt-6 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-[13px] text-rose-800" role="alert">
            {error}
          </div>
        )}
        {signedOut && !error && (
          <div className="mt-6 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[13px] text-emerald-800">You&apos;ve been signed out.</div>
        )}

        {/* Email and password is the sign-in. Google is offered too only when its keys are set. */}
        {env.passwordSignIn && (
          <div className="mt-8">
            <PasswordSignIn returnTo={returnTo} />
          </div>
        )}

        {env.googleConfigured && (
          <>
            {env.passwordSignIn && (
              <div className="mt-8 flex items-center gap-3 text-[12px] text-ink-400">
                <div className="h-px flex-1 bg-ink-100" />
                or
                <div className="h-px flex-1 bg-ink-100" />
              </div>
            )}
            <div className={env.passwordSignIn ? "mt-5" : "mt-8"}>
              {env.gisButton ? (
                <GoogleSignIn clientId={env.googleClientId} returnTo={returnTo} />
              ) : (
                <a
                  href={`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`}
                  className="flex h-11 w-full items-center justify-center gap-3 rounded-lg border border-ink-200 bg-white text-sm font-medium text-ink-900 shadow-card transition-colors hover:bg-ink-50"
                >
                  <GoogleMark /> Continue with Google
                </a>
              )}
            </div>
          </>
        )}

        {!env.passwordSignIn && !env.googleConfigured && (
          <div className="mt-8 rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-[13px] text-amber-900">
            Sign-in isn&apos;t configured on this server (PASSWORD_SIGN_IN, or GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET).
          </div>
        )}

        {dev && (
          <div className="mt-8 border-t border-ink-100 pt-5">
            <div className="text-[12px] font-medium text-ink-400">Local review only</div>
            <div className="mt-2 flex gap-2">
              <a href={devHref("admin")} className="flex h-9 flex-1 items-center justify-center rounded-lg border border-ink-200 text-[13px] font-medium text-ink-800 hover:bg-ink-50">
                Admin
              </a>
              <a href={devHref("buyer")} className="flex h-9 flex-1 items-center justify-center rounded-lg border border-ink-200 text-[13px] font-medium text-ink-800 hover:bg-ink-50">
                Buyer
              </a>
            </div>
          </div>
        )}

        <Link href="/catalogue" className="mt-8 inline-block text-[13px] font-medium text-brand-700 hover:underline">
          ← Back to catalogue
        </Link>
      </div>
    </div>
  );
}
