import { redirect } from "next/navigation";

// The companies module was removed from the dashboard; old links land on the pipeline.
export default function RemovedPage() {
  redirect("/pipeline");
}
