import { redirect } from "next/navigation";

/** The commit list was replaced by the version history in December 2026 (website 1.0.5). */
export default function CommitsPage() {
  redirect("/updates");
}
