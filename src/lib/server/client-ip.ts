import { env } from "./env";

/**
 * The visitor's IP address as seen by the proxy in front of the app.
 *
 * X-Forwarded-For is "client, proxy1, proxy2": every proxy appends the
 * address it received the request from. Only the entries added by our own
 * proxies can be trusted; anything to their left was sent by the visitor and
 * can be made up. With TRUSTED_PROXY_HOPS proxies in front (default 1), the
 * real client is that many entries from the right. With 0, the app is
 * reached directly and no forwarding header is believed.
 */
export function clientIpFrom(h: Headers): string | null {
  const hops = env.trustedProxyHops;
  if (hops === 0) return null;
  const chain = (h.get("x-forwarded-for") ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (chain.length) return chain[Math.max(0, chain.length - hops)].slice(0, 64);
  return h.get("x-real-ip")?.trim().slice(0, 64) || null;
}
