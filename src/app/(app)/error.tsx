"use client";

import { ErrorState } from "@/components/ui/primitives";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <ErrorState
      className="min-h-[50vh]"
      title="Something went wrong"
      message={
        <>
          The error has been logged{error.digest ? ` (reference ${error.digest})` : ""}. Try again, or contact an admin if it
          keeps happening.
        </>
      }
      onRetry={reset}
    />
  );
}
