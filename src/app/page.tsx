import { redirect } from "next/navigation";

/** The shareable link: everyone lands on the catalogue. */
export default function Home() {
  redirect("/catalogue");
}
