import { redirect } from "next/navigation";

// The samples module was removed from the dashboard; old links land on the pipeline.
export default function RemovedPage() {
  redirect("/pipeline");
}
