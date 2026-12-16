"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

const LABELS = { new: "New", contacted: "Contacted", closed: "Closed" } as const;

/** Marks an enquiry as new / contacted / closed so the team doesn't double-reply. */
export function EnquiryStatus({ id, status }: { id: number; status: string }) {
  const router = useRouter();
  const [value, setValue] = useState(status);
  const [busy, setBusy] = useState(false);
  return (
    <select
      aria-label="Enquiry status"
      value={value}
      disabled={busy}
      onChange={async (e) => {
        const next = e.target.value;
        setValue(next);
        setBusy(true);
        await fetch(`/api/admin/enquiries/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ status: next }) });
        setBusy(false);
        router.refresh();
      }}
      className={`h-8 rounded-lg border px-2 text-[12.5px] font-medium ${value === "new" ? "border-brand-300 bg-brand-50 text-brand-800" : "border-ink-200 bg-white text-ink-700"}`}
    >
      {Object.entries(LABELS).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}
