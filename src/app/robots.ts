import type { MetadataRoute } from "next";

/**
 * Keeps search engines out, matching the site-wide noindex in the root
 * layout. To list the public catalogue in search, change both together.
 */
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: "*", disallow: ["/"] } };
}
