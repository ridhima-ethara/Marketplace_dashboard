"use client";

import Script from "next/script";
import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";

type CredentialResponse = { credential?: string };
type GoogleId = {
  initialize: (o: Record<string, unknown>) => void;
  renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
  cancel: () => void;
};
declare global {
  interface Window {
    google?: { accounts?: { id?: GoogleId } };
  }
}

const MESSAGES: Record<string, string> = {
  not_authorized: "This Google account isn't authorised for Ethara sample data. Ask an admin to approve your company email.",
  disabled: "Your access has been disabled. Contact an Ethara admin if you think this is a mistake.",
  unverified: "Google didn't confirm this email address as verified, so sign-in was refused.",
  verification: "We couldn't verify the sign-in token from Google. Please try again.",
  expired: "The sign-in attempt expired. Please try again.",
  rate_limited: "Too many sign-in attempts. Wait a few minutes and try again.",
  not_configured: "Google sign-in isn't configured on this server yet.",
};

/**
 * "Sign in with Google" via Google Identity Services. Google returns a signed
 * ID token to this page; it is posted to our server, which verifies it before
 * any session exists. The browser never receives Drive or session tokens.
 */
export function GoogleSignIn({ clientId, returnTo, hostedDomain }: { clientId: string; returnTo: string; hostedDomain?: string }) {
  const el = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Latest credential handler, read by Google's callback (set once at initialize).
  const handler = useRef<(r: CredentialResponse) => void>(() => {});
  const [attempt, setAttempt] = useState(0);
  const [scriptLoaded, setScriptLoaded] = useState(false);

  useEffect(() => {
    handler.current = async (r: CredentialResponse) => {
      if (!r.credential) return setError(MESSAGES.expired);
      setBusy(true);
      setError(null);
      try {
        const res = await fetch("/api/auth/google", {
          method: "POST",
          headers: { "content-type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ credential: r.credential, returnTo }),
        });
        const body = (await res.json().catch(() => ({}))) as { redirect?: string; error?: string };
        if (res.ok && body.redirect) {
          window.location.assign(body.redirect);
          return;
        }
        setError(MESSAGES[body.error ?? ""] ?? "Sign-in failed. Please try again.");
      } catch {
        setError("Network error while signing in. Please try again.");
      }
      setBusy(false);
      setAttempt((n) => n + 1); // the nonce is single-use: re-initialise for the next try
    };
  }, [returnTo]);

  useEffect(() => {
    const gid = window.google?.accounts?.id;
    const node = el.current;
    if (!gid || !node) return;
    let cancelled = false;
    (async () => {
      const res = await fetch("/api/auth/google/nonce", { method: "POST", credentials: "same-origin" });
      const { nonce } = (await res.json()) as { nonce: string };
      if (cancelled) return;
      gid.initialize({
        client_id: clientId,
        callback: (r: CredentialResponse) => handler.current(r),
        nonce,
        ux_mode: "popup",
        context: "signin",
        auto_select: false,
        itp_support: true,
        use_fedcm_for_button: true,
        ...(hostedDomain ? { hd: hostedDomain } : {}),
      });
      node.innerHTML = "";
      gid.renderButton(node, {
        type: "standard",
        theme: document.documentElement.classList.contains("dark") ? "filled_black" : "outline",
        size: "large",
        text: "continue_with",
        shape: "rectangular",
        logo_alignment: "center",
        width: Math.min(384, node.clientWidth || 384),
      });
      setReady(true);
    })().catch(() => setError("Couldn't start Google sign-in. Refresh and try again."));
    return () => {
      cancelled = true;
    };
  }, [clientId, hostedDomain, attempt, scriptLoaded]);

  return (
    <div>
      <Script src="https://accounts.google.com/gsi/client" strategy="afterInteractive" onReady={() => setScriptLoaded(true)} />
      <div className="relative min-h-[44px]">
        <div ref={el} className="flex w-full justify-center [color-scheme:normal]" aria-busy={!ready || busy} />
        {(!ready || busy) && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 rounded-lg border border-ink-200 bg-white text-[13px] text-ink-500">
            <Loader2 className="h-4 w-4 animate-spin" /> {busy ? "Verifying with Google…" : "Loading Google sign-in…"}
          </div>
        )}
      </div>
      {error && (
        <div className="mt-3 rounded-lg border border-rose-200 bg-rose-50 px-3.5 py-3 text-[13px] text-rose-800" role="alert">
          {error}
        </div>
      )}
    </div>
  );
}
