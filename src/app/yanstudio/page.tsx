import type { Metadata } from "next";
import YanStudioPage from "@/components/YanStudioPage";
import { getServerT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getServerT();
  return {
    title: t("YanStudio: websites, iOS apps and AI agents"),
    description: t("Websites, iOS apps and AI agents for businesses, from the founder of YanLearn. A separate paid business, not part of YanLearn."),
  };
}

export default function Page() {
  return <YanStudioPage />;
}
