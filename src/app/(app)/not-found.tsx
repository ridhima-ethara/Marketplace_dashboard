import Link from "next/link";
import { SearchX } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";

export default function NotFound() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-ink-100 text-ink-600">
        <SearchX className="h-5 w-5" />
      </div>
      <h1 className="text-xl font-semibold text-ink-950">Not found</h1>
      <p className="mt-2 max-w-md text-sm text-ink-500">
        This record doesn&apos;t exist in the active pipeline, or it isn&apos;t assigned to you.
      </p>
      <Link href="/pipeline" className={buttonClass("primary", "md", "mt-6")}>
        Go to pipeline
      </Link>
    </div>
  );
}
