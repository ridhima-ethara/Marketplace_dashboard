"use client";

import type { CatalogueBeaconAction } from "@/lib/shared/audit-actions";

/** Reports a catalogue page view once it has actually rendered (never on prefetch). Fire-and-forget. */
export function catalogueBeacon(action: CatalogueBeaconAction, extra: { dataset?: string; query?: string; category?: string } = {}) {
  fetch("/api/catalogue/beacon", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ action, ...extra }),
    keepalive: true,
  }).catch(() => {});
}
