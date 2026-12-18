import { env } from "@/lib/server/env";
import { clientInfo } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { landingFor } from "@/lib/server/google/identity";
import { signUpWithPassword } from "@/lib/server/password-auth";
import { json, PASSWORD_ERRORS, readJson, sameOrigin, str } from "@/lib/server/password-route";
import { safeReturnTo } from "@/lib/shared/auth-links";

/**
 * Creates a buyer account with an email and password. It signs in at once if
 * the exact email is on the buyer list; otherwise it waits for approval.
 */
export async function POST(req: Request) {
  if (!env.passwordSignIn) return json(404, { error: "not_found" });
  if (!sameOrigin(req)) return json(403, { error: "bad_origin" });
  const body = await readJson(req);
  const email = str(body?.email, 254);
  const password = str(body?.password, 1000);
  if (!email.trim() || !password) return json(400, { error: "bad_request", message: PASSWORD_ERRORS.bad_request });

  const { ip, userAgent } = await clientInfo();
  if (!rateLimit(`pw-up:ip:${ip ?? "unknown"}`, 10, 3600)) return json(429, { error: "rate_limited", message: PASSWORD_ERRORS.rate_limited });

  const returnTo = safeReturnTo(str(body?.returnTo, 2000) || null, "/catalogue");
  const out = await signUpWithPassword(
    { email, password, name: str(body?.name, 200), organisation: str(body?.organisation, 200) },
    { ip, userAgent, returnTo },
  );
  if (!out.ok) return json(out.reason === "exists" || out.reason === "pending" ? 409 : 400, { error: out.reason, message: out.message ?? PASSWORD_ERRORS[out.reason] });
  if ("pending" in out) return json(202, { pending: true });
  return json(200, { redirect: landingFor(out.role, returnTo) });
}
