import { redirect } from "next/navigation";

// The Overview module was removed; old links land on the pipeline table.
export default function OverviewPage() {
  redirect("/pipeline");
}
