"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { signInHref } from "@/lib/shared/auth-links";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public code?: string,
    public details?: unknown,
  ) {
    super(message);
  }
}

export async function apiFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, headers: { "content-type": "application/json", ...(init?.headers ?? {}) } });
  if (res.status === 401) {
    const body = await res.json().catch(() => ({}));
    if (body?.error?.code === "unauthenticated") {
      // Session missing or expired while browsing samples: go through Google
      // Google sign-in and come back to the same folder/file. A full navigation is
      // intended so the server re-checks the session.
      window.location.href = signInHref(window.location.pathname + window.location.search + window.location.hash);
    }
    throw new ApiError(401, body?.error?.message ?? "Sign in required", body?.error?.code);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new ApiError(res.status, body?.error?.message ?? `Request failed (${res.status})`, body?.error?.code, body?.error);
  }
  return res.json() as Promise<T>;
}

/**
 * Minimal data hook. State is keyed by URL so a new URL is "loading" without
 * a synchronous reset, and previous data stays on screen until fresh data lands.
 */
export function useApi<T>(url: string | null) {
  const [nonce, setNonce] = useState(0);
  const key = url ? `${url}#${nonce}` : null;
  const [state, setState] = useState<{ key: string | null; data: T | null; error: ApiError | null }>({ key: null, data: null, error: null });
  const ctrl = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!url || !key) return;
    ctrl.current?.abort();
    const c = new AbortController();
    ctrl.current = c;
    apiFetch<T>(url, { signal: c.signal })
      .then((d) => {
        if (!c.signal.aborted) setState({ key, data: d, error: null });
      })
      .catch((e) => {
        if (c.signal.aborted || (e as Error).name === "AbortError") return;
        setState((s) => ({ key, data: s.data, error: e instanceof ApiError ? e : new ApiError(0, (e as Error).message) }));
      });
    return () => c.abort();
  }, [url, key]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const setData = useCallback((d: T) => setState((s) => ({ ...s, data: d })), []);
  const current = state.key === key;
  return {
    data: state.data,
    error: current ? state.error : null,
    loading: Boolean(url) && !current,
    reload,
    setData,
  };
}

/** Fire-and-forget page-view beacon; the server validates and records it. */
export function useAuditBeacon(action: "dashboard.viewed" | "company.opened", leadId?: string) {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    fetch("/api/audit/beacon", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action, leadId, path: window.location.pathname }),
      keepalive: true,
    }).catch(() => {});
  }, [action, leadId]);
}
