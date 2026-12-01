import { cookies, headers } from "next/headers";
import { zh } from "./dictionary";
import { LANG_COOKIE, pickLang, translate, type Lang, type TranslateVars } from "./lang";

/** The visitor's language in a server component: saved choice, then browser. */
export async function getServerLang(): Promise<Lang> {
  const [cookieStore, headerList] = await Promise.all([cookies(), headers()]);
  return pickLang(cookieStore.get(LANG_COOKIE)?.value, headerList.get("accept-language"));
}

export async function getServerT(): Promise<(english: string, vars?: TranslateVars) => string> {
  const lang = await getServerLang();
  return (english, vars) => translate(zh, lang, english, vars);
}
