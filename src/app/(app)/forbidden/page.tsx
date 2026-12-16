import Link from "next/link";
import { Lock } from "lucide-react";
import { buttonClass } from "@/components/ui/primitives";

export const metadata = { title: "Access restricted" };

export default function Forbidden() {
  return (
    <div className="flex min-h-[60vh] flex-col items-center justify-center text-center">
      <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-brand-50 text-brand-700">
        <Lock className="h-5 w-5" />
      </div>
      <h1 className="text-xl font-semibold text-ink-950">You don&apos;t have access to this area</h1>
      <p className="mt-2 max-w-md text-sm text-ink-500">
        Your role doesn&apos;t include the permission this page needs. An admin can change your access in User Management.
      </p>
      <Link href="/catalogue" className={buttonClass("primary", "md", "mt-6")}>
        Back to catalogue
      </Link>
    </div>
  );
}
