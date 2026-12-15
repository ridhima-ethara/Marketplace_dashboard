"use client";

import { useAuditBeacon } from "@/lib/client/fetch";

export function CompanyBeacon({ leadId }: { leadId: string }) {
  useAuditBeacon("company.opened", leadId);
  return null;
}
