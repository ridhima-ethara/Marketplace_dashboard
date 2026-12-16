"use client";

import { useState, type FormEvent } from "react";
import { Loader2 } from "lucide-react";

type Mode = "signin" | "signup";

const input =
  "h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-sm text-ink-900 outline-none transition-colors placeholder:text-ink-400 focus:border-brand-500 focus:ring-2 focus:ring-brand-500/20";
const label = "mb-1.5 block text-[13px] font-medium text-ink-700";

/** Email and password sign-in (buyers and staff) and sign-up (buyers). */
export function PasswordSignIn({ returnTo }: { returnTo: string }) {
  const [mode, setMode] = useState<Mode>("signin");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  const switchTo = (m: Mode) => {
    setMode(m);
    setError(null);
    setPending(false);
  };

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const body: Record<string, string> = { returnTo };
    for (const [k, v] of form.entries()) if (typeof v === "string") body[k] = v;
    if (mode === "signup" && body.password !== body.confirm) {
      setError("The two passwords don't match.");
      return;
    }
    delete body.confirm;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(`/api/auth/password/${mode}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify(body),
      });
      const out = (await res.json().catch(() => ({}))) as { redirect?: string; pending?: boolean; message?: string };
      if (res.ok && out.redirect) {
        window.location.assign(out.redirect);
        return;
      }
      if (res.ok && out.pending) setPending(true);
      else setError(out.message ?? "Sign-in failed. Try again.");
    } catch {
      setError("Network error. Try again.");
    }
    setBusy(false);
  }

  if (pending)
    return (
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-3 text-[13px] text-emerald-800" role="status">
        Account created. It needs approval before you can sign in. Your Ethara contact will let you know, then sign in with the same email and password.
        <button type="button" onClick={() => switchTo("signin")} className="mt-2 block font-medium text-emerald-900 underline">
          Back to sign in
        </button>
      </div>
    );

  return (
    <form onSubmit={submit} className="space-y-4" noValidate={false}>
      {mode === "signup" && (
        <>
          <div>
            <label htmlFor="pw-name" className={label}>Name</label>
            <input id="pw-name" name="name" autoComplete="name" required maxLength={120} className={input} />
          </div>
          <div>
            <label htmlFor="pw-org" className={label}>Organisation</label>
            <input id="pw-org" name="organisation" autoComplete="organization" required maxLength={160} className={input} />
          </div>
        </>
      )}
      <div>
        <label htmlFor="pw-email" className={label}>Work email</label>
        <input id="pw-email" name="email" type="email" autoComplete="email" required maxLength={254} className={input} />
      </div>
      <div>
        <label htmlFor="pw-password" className={label}>Password</label>
        <input
          id="pw-password"
          name="password"
          type="password"
          autoComplete={mode === "signup" ? "new-password" : "current-password"}
          required
          minLength={mode === "signup" ? 10 : undefined}
          maxLength={200}
          className={input}
        />
        {mode === "signup" && <p className="mt-1.5 text-[12px] text-ink-500">At least 10 characters.</p>}
      </div>
      {mode === "signup" && (
        <div>
          <label htmlFor="pw-confirm" className={label}>Confirm password</label>
          <input id="pw-confirm" name="confirm" type="password" autoComplete="new-password" required maxLength={200} className={input} />
        </div>
      )}

      {error && (
        <div className="rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-[13px] text-rose-800" role="alert">
          {error}
        </div>
      )}

      <button
        type="submit"
        disabled={busy}
        className="flex h-11 w-full items-center justify-center gap-2 rounded-lg bg-brand-700 text-sm font-medium text-white transition-colors hover:bg-brand-800 disabled:opacity-60"
      >
        {busy && <Loader2 className="h-4 w-4 animate-spin" />}
        {mode === "signin" ? "Sign in" : "Create account"}
      </button>

      <p className="text-center text-[13px] text-ink-500">
        {mode === "signin" ? (
          <>
            New here?{" "}
            <button type="button" onClick={() => switchTo("signup")} className="font-medium text-brand-700 hover:underline">
              Create an account
            </button>
          </>
        ) : (
          <>
            Have an account?{" "}
            <button type="button" onClick={() => switchTo("signin")} className="font-medium text-brand-700 hover:underline">
              Sign in
            </button>
          </>
        )}
      </p>
    </form>
  );
}
