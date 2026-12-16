import "server-only";
import { NextResponse } from "next/server";
import { ZodError } from "zod";
import { getCurrentUser, actorOf, type CurrentUser } from "./session";
import { recordAudit } from "./audit";
import { logger } from "./logger";
import { rateLimit } from "./rate-limit";
import { clientIpFrom } from "./client-ip";
import { DriveError } from "./google/drive";
import { GoogleReauthRequired } from "./google/oauth";
import { PUBLIC_PERMISSIONS, type Permission } from "../shared/permissions";
import { signInHref } from "../shared/auth-links";

import { HttpError } from "./http-error";

export { HttpError };

export function jsonError(status: number, message: string, code?: string) {
  return NextResponse.json({ error: { message, code } }, { status });
}

/**
 * The dashboard page that shows a given API resource, so a sign-in started
 * from a direct API link (e.g. a pasted download URL) comes back somewhere a
 * person can use instead of to raw bytes.
 */
export function pageForApiPath(pathname: string): string {
  const file = pathname.match(/^\/api\/companies\/([^/]+)\/drive\/files\/([^/]+)\//);
  if (file) return `/companies/${file[1]}?file=${file[2]}`;
  const company = pathname.match(/^\/api\/companies\/([^/]+)\//);
  if (company) return `/companies/${company[1]}?item=first`;
  const sample = pathname.match(/^\/api\/catalogue\/samples\//);
  if (sample) return "/catalogue";
  if (/^\/api\/catalogue\/files\//.test(pathname)) return "/catalogue";
  return "/";
}

/**
 * 401 for API calls from the app. A browser that opened the API URL directly
 * (a top-level navigation) is sent to Google sign-in instead, then back to the
 * matching page.
 */
function unauthenticated(req: Request): Response {
  if (req.method === "GET" && req.headers.get("sec-fetch-mode") === "navigate") {
    return NextResponse.redirect(new URL(signInHref(pageForApiPath(new URL(req.url).pathname)), req.url), 303);
  }
  return jsonError(401, "Sign in required", "unauthenticated");
}

type Options = {
  permission?: Permission | Permission[]; // any-of
  rate?: { bucket: string; limit: number; windowSeconds: number };
};

/**
 * Wraps a route handler with authentication, authorisation (backend-enforced)
 * and per-user rate limiting. Denials are written to the audit trail.
 */
export function withUser<C>(
  opts: Options,
  handler: (req: Request, user: CurrentUser, ctx: C) => Promise<Response>,
) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const user = await getCurrentUser();
      if (!user) return unauthenticated(req);

      const needed = opts.permission ? ([] as Permission[]).concat(opts.permission) : [];
      if (needed.length && !needed.some((p) => user.permissions.has(p))) {
        await recordAudit(actorOf(user), {
          action: "access.denied",
          result: "denied",
          resourceType: "api",
          resourceId: new URL(req.url).pathname,
          metadata: { required: needed },
        });
        return jsonError(403, "You do not have permission for this action", "forbidden");
      }
      if (opts.rate) {
        const ok = rateLimit(`${opts.rate.bucket}:${user.id}`, opts.rate.limit, opts.rate.windowSeconds);
        if (!ok) return jsonError(429, "Too many requests, slow down", "rate_limited");
      }
      return await handler(req, user, ctx);
    } catch (err) {
      return handleError(req, err);
    }
  };
}

/**
 * For public dashboard data (pipeline, KPIs, charts, exports). Visitors who
 * aren't signed in get `null` and may only use PUBLIC_PERMISSIONS. Signed-in
 * users are checked against their role as usual. Sample and Drive routes
 * must use withUser, never this.
 */
export function withViewer<C>(
  opts: Options,
  handler: (req: Request, user: CurrentUser | null, ctx: C) => Promise<Response>,
) {
  return async (req: Request, ctx: C): Promise<Response> => {
    try {
      const user = await getCurrentUser();
      const needed = opts.permission ? ([] as Permission[]).concat(opts.permission) : [];
      const has = (p: Permission) => (user ? user.permissions.has(p) : PUBLIC_PERMISSIONS.includes(p));
      if (needed.length && !needed.some(has)) {
        if (!user) return unauthenticated(req);
        await recordAudit(actorOf(user), {
          action: "access.denied",
          result: "denied",
          resourceType: "api",
          resourceId: new URL(req.url).pathname,
          metadata: { required: needed },
        });
        return jsonError(403, "You do not have permission for this action", "forbidden");
      }
      if (opts.rate) {
        const ip = clientIpFrom(req.headers) ?? "unknown";
        const ok = rateLimit(`${opts.rate.bucket}:${user ? user.id : `ip:${ip}`}`, opts.rate.limit, opts.rate.windowSeconds);
        if (!ok) return jsonError(429, "Too many requests, slow down", "rate_limited");
      }
      return await handler(req, user, ctx);
    } catch (err) {
      return handleError(req, err);
    }
  };
}

function handleError(req: Request, err: unknown): Response {
  if (err instanceof HttpError) return jsonError(err.status, err.message, err.code);
  if (err instanceof DriveError) return jsonError(err.status, err.message, `drive_${err.reason}`);
  if (err instanceof GoogleReauthRequired) return jsonError(401, "Reconnect Google Drive to load samples", "google_reauth_required");
  if (err instanceof ZodError) return jsonError(400, "Invalid request", "bad_request");
  if (err instanceof SyntaxError) return jsonError(400, "Invalid JSON", "bad_request");
  logger.error("api.unhandled", { path: new URL(req.url).pathname, error: String(err), stack: (err as Error)?.stack });
  return jsonError(500, "Something went wrong. The error has been logged.", "internal");
}
