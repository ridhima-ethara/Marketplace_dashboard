import Image from "next/image";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/server/session";
import { env } from "@/lib/server/env";
import { safeReturnTo } from "@/lib/shared/auth-links";
import { GoogleSignIn } from "@/components/auth/google-sign-in";
import Link from "next/link";
import { ThemeToggle } from "@/components/theme/theme-toggle";
import { ShieldCheck, FolderSearch, ScrollText } from "lucide-react";

export const metadata = { title: "Sign in" };

const ERRORS: Record<string, string> = {
  not_authorized: "This account isn't authorised for the Ethara data sourcing platform. Ask an admin to approve your company email.",
  disabled: "Your access has been disabled. Contact an Ethara admin if you think this is a mistake.",
  unverified: "Google didn't confirm this email address as verified, so sign-in was refused.",
  verification: "We couldn't verify the sign-in response from Google. Please try again.",
  expired: "The sign-in attempt expired or was interrupted. Please try again.",
  cancelled: "Sign-in was cancelled.",
  rate_limited: "Too many sign-in attempts. Wait a few minutes and try again.",
  not_configured: "Google sign-in isn't configured on this server yet (GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET).",
};

export default async function LoginPage({ searchParams }: PageProps<"/login">) {
  const sp = await searchParams;
  const returnTo = safeReturnTo(typeof sp.returnTo === "string" ? sp.returnTo : null);
  // Already signed in: carry on to whatever was requested.
  if (await getCurrentUser()) redirect(returnTo);
  const error = typeof sp.error === "string" ? (ERRORS[sp.error] ?? "Sign-in failed. Please try again.") : null;
  const signedOut = sp.signed_out === "1";
  const domains = env.allowedEmailDomains;

  return (
    <div className="grid min-h-screen lg:grid-cols-[1.1fr_1fr]">
      <section className="tokens-light relative hidden overflow-hidden bg-ink-950 lg:flex lg:flex-col lg:justify-between lg:p-12">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-40 -top-40 h-[520px] w-[520px] rounded-full opacity-[0.18]"
          style={{ background: "radial-gradient(circle, #ee00ee 0%, transparent 65%)" }}
        />
        <Image src="/brand/ethara-logo-light.png" alt="Ethara.AI" width={883} height={282} className="relative h-9 w-auto self-start" priority />
        <div className="relative max-w-md">
          <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-brand-400">Data Sourcing Intelligence</p>
          <h1 className="mt-3 text-3xl font-semibold leading-tight tracking-tight text-white">
            Every lead, sample and QC finding in one governed workspace.
          </h1>
          <ul className="mt-8 space-y-4 text-[14px] text-ink-300">
            <li className="flex gap-3">
              <FolderSearch className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" />
              Inspect seller samples natively: documents, imaging, CAD, audio and video, with no detour through Drive.
            </li>
            <li className="flex gap-3">
              <ShieldCheck className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" />
              Claimed volumes and QC grades exactly as recorded in the pipeline tracker.
            </li>
            <li className="flex gap-3">
              <ScrollText className="mt-0.5 h-5 w-5 shrink-0 text-brand-400" />
              A tamper-resistant audit trail of who signed in and what they opened.
            </li>
          </ul>
        </div>
        <p className="relative text-[12px] text-ink-500">© Ethara.AI · Internal platform</p>
      </section>

      <section className="relative flex items-center justify-center bg-white px-6 py-12">
        <ThemeToggle className="absolute right-5 top-5" />
        <div className="w-full max-w-sm">
          <Image src="/brand/ethara-logo-dark.png" alt="Ethara.AI" width={1200} height={384} className="mb-10 h-8 w-auto lg:hidden dark:hidden" priority />
          <Image src="/brand/ethara-logo-light.png" alt="Ethara.AI" width={883} height={282} className="mb-10 hidden h-8 w-auto dark:block lg:dark:hidden" />
          <h2 className="text-2xl font-semibold tracking-tight text-ink-950">Sign in with Google</h2>
          <p className="mt-1.5 text-sm text-ink-500">
            Needed only to view or download sample files. Use your Ethara Google account
            {domains.length ? ` (${domains.map((d) => `@${d}`).join(", ")})` : ""}.
          </p>

          {error && (
            <div className="mt-6 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-[13px] text-rose-800" role="alert">
              {error}
            </div>
          )}
          {signedOut && !error && (
            <div className="mt-6 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[13px] text-emerald-800">
              You&apos;ve been signed out.
            </div>
          )}

          <div className="mt-8">
            {env.googleConfigured ? (
              env.gisButton ? (
                <GoogleSignIn clientId={env.googleClientId} returnTo={returnTo} hostedDomain={domains.length === 1 ? domains[0] : undefined} />
              ) : (
                <a
                  href={`/api/auth/google/start?returnTo=${encodeURIComponent(returnTo)}`}
                  className="flex h-11 w-full items-center justify-center gap-3 rounded-lg border border-ink-200 bg-white text-sm font-medium text-ink-900 shadow-card transition-colors hover:bg-ink-50"
                >
                  <svg viewBox="0 0 48 48" className="h-[18px] w-[18px]" aria-hidden>
                    <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                    <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                    <path fill="#FBBC05" d="M10.53 28.59A14.5 14.5 0 0 1 9.5 24c0-1.59.28-3.14.76-4.59l-7.98-6.19A23.9 23.9 0 0 0 0 24c0 3.87.92 7.53 2.56 10.78l7.97-6.19z" />
                    <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                  </svg>
                  Continue with Google
                </a>
              )
            ) : (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-3 text-[13px] text-amber-900">{ERRORS.not_configured}</div>
            )}
          </div>
          <Link
            href="/pipeline"
            className="mt-3 flex h-11 w-full items-center justify-center rounded-lg border border-ink-200 text-sm font-medium text-ink-700 hover:bg-ink-50"
          >
            Continue to the public dashboard
          </Link>
          <p className="mt-6 text-[12px] leading-relaxed text-ink-500">
            Sign-in uses Google Identity Services: Google confirms who you are and Ethara verifies that on its server. Viewing
            samples then needs one-time, read-only Google Drive access, which stays on the server and is never exposed to your
            browser. Sign-ins, previews and downloads are recorded in the audit log.
          </p>
        </div>
      </section>
    </div>
  );
}
