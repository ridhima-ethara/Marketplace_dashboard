import { env } from "@/lib/server/env";
import { clientInfo } from "@/lib/server/session";
import { rateLimit } from "@/lib/server/rate-limit";
import { landingFor } from "@/lib/server/google/identity";
import { signInWithPassword } from "@/lib/server/password-auth";
import { json, PASSWORD_ERRORS, readJson, sameOrigin, str } from "@/lib/server/password-route";
import { safeReturnTo } from "@/lib/shared/auth-links";

/** Email and password sign-in, for buyers and staff. Responds with where to go next. */
export async function POST(req: Request) {
  if (!env.passwordSignIn) return json(404, { error: "not_found" });
  if (!sameOrigin(req)) return json(403, { error: "bad_origin" });
  const body = await readJson(req);
  const email = str(body?.email, 254).trim().toLowerCase();
  const password = str(body?.password, 1000);
  if (!email || !password) return json(400, { error: "bad_request", message: PASSWORD_ERRORS.bad_request });

  const { ip, userAgent } = await clientInfo();
  // Per address and per email, so guessing one account's password is slow from anywhere.
  if (!rateLimit(`pw-in:ip:${ip ?? "unknown"}`, 30, 900) || !rateLimit(`pw-in:email:${email}`, 10, 900))
    return json(429, { error: "rate_limited", message: PASSWORD_ERRORS.rate_limited });

  const returnTo = safeReturnTo(str(body?.returnTo, 2000) || null, "/catalogue");
  const out = await signInWithPassword({ email, password }, { ip, userAgent, returnTo });
  if (!out.ok) return json(out.reason === "invalid" ? 401 : 403, { error: out.reason, message: PASSWORD_ERRORS[out.reason] });
  return json(200, { redirect: landingFor(out.role, returnTo) });
}
