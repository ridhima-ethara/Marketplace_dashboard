"use client";

import { useEffect, useState } from "react";
import { CheckCircle2, Loader2, X } from "lucide-react";
import { Button, buttonClass, cn } from "@/components/ui/primitives";
import { ENQUIRY_INTERESTS, type EnquiryInterest } from "@/lib/shared/catalogue";

type Choice = { slug: string; title: string };

/** "Request access" for one dataset, or for one picked from a list. */
export function EnquiryDialog({
  datasets,
  initialSlug,
  initialInterest = "full_dataset",
  onClose,
}: {
  datasets: Choice[];
  initialSlug?: string;
  initialInterest?: EnquiryInterest;
  onClose: () => void;
}) {
  const [slug, setSlug] = useState(initialSlug ?? datasets[0]?.slug ?? "");
  const [interest, setInterest] = useState<EnquiryInterest>(initialInterest);
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const chosen = datasets.find((d) => d.slug === slug);
  const pick = !initialSlug && datasets.length > 1;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const send = async () => {
    if (!slug) return;
    setState("sending");
    const res = await fetch(`/api/catalogue/datasets/${encodeURIComponent(slug)}/enquiry`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ interest, message: message.trim() || undefined }),
    }).catch(() => null);
    setState(res?.ok ? "sent" : "error");
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-labelledby="enquiry-title">
      <div className="absolute inset-0 bg-ink-950/50" onClick={onClose} />
      <div className="relative w-full max-w-lg rounded-2xl border border-ink-200 bg-white p-6 shadow-pop">
        <button onClick={onClose} className="absolute right-4 top-4 rounded-md p-1 text-ink-400 hover:bg-ink-100 hover:text-ink-700" aria-label="Close">
          <X className="h-4 w-4" />
        </button>
        {state === "sent" ? (
          <div className="py-4 text-center">
            <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" />
            <h2 className="mt-3 text-lg font-semibold text-ink-950">Thanks, we&apos;ve got it</h2>
            <p className="mt-1.5 text-[13.5px] text-ink-600">Our team will reply to your email about {chosen?.title ?? "this dataset"} shortly.</p>
            <Button variant="primary" className="mt-5" onClick={onClose}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <h2 id="enquiry-title" className="text-lg font-semibold text-ink-950">
              Request data
            </h2>
            {pick ? (
              <label className="mt-4 block text-[13px] font-medium text-ink-800">
                Dataset
                <select
                  value={slug}
                  onChange={(e) => setSlug(e.target.value)}
                  className="mt-1.5 h-10 w-full rounded-lg border border-ink-200 bg-white px-3 text-[13.5px] font-normal text-ink-900 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100"
                >
                  {datasets.map((d) => (
                    <option key={d.slug} value={d.slug}>
                      {d.title}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              <p className="mt-1 text-[13.5px] text-ink-600">{chosen?.title}</p>
            )}
            <fieldset className="mt-5 space-y-2">
              <legend className="mb-2 text-[13px] font-medium text-ink-800">What are you interested in?</legend>
              {(Object.keys(ENQUIRY_INTERESTS) as EnquiryInterest[]).map((k) => (
                <label
                  key={k}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 rounded-lg border px-3.5 py-2.5 text-[13.5px] transition-colors",
                    interest === k ? "border-brand-400 bg-brand-50 text-ink-950" : "border-ink-200 text-ink-700 hover:border-ink-300",
                  )}
                >
                  <input type="radio" name="interest" value={k} checked={interest === k} onChange={() => setInterest(k)} className="accent-[#c400c8]" />
                  {ENQUIRY_INTERESTS[k]}
                </label>
              ))}
            </fieldset>
            <label className="mt-4 block text-[13px] font-medium text-ink-800">
              Anything we should know? <span className="font-normal text-ink-400">(optional)</span>
              <textarea
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                maxLength={4000}
                rows={4}
                placeholder="Volume you need, intended use, timelines, formats…"
                className="mt-1.5 w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-[13.5px] font-normal text-ink-900 placeholder:text-ink-400 focus:border-brand-400 focus:outline-none focus:ring-2 focus:ring-brand-100"
              />
            </label>
            {state === "error" && <p className="mt-2 text-[13px] text-rose-700">That didn&apos;t send. Please try again in a moment.</p>}
            <div className="mt-5 flex justify-end gap-2">
              <Button onClick={onClose}>Cancel</Button>
              <button onClick={send} disabled={state === "sending" || !slug} className={buttonClass("primary", "md", "bg-brand-600 hover:bg-brand-700")}>
                {state === "sending" && <Loader2 className="h-4 w-4 animate-spin" />}
                Send request
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
