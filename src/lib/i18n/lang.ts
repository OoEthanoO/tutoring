// Site language. English is the source language: every string in the code is
// written in English and looked up in the Chinese dictionary when the visitor
// has chosen Chinese (Simplified, for the parents most families are).
export type Lang = "en" | "zh";

export const LANG_COOKIE = "yl_lang";
export const LANG_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isLang(value: unknown): value is Lang {
  return value === "en" || value === "zh";
}

/** The saved choice wins; otherwise Chinese when the browser prefers any Chinese. */
export function pickLang(saved: string | null | undefined, acceptLanguage: string | null | undefined): Lang {
  if (isLang(saved)) return saved;
  const first = (acceptLanguage ?? "")
    .split(",")
    .map((part) => part.split(";")[0].trim().toLowerCase())
    .find((tag) => tag.length > 0);
  return first?.startsWith("zh") ? "zh" : "en";
}

/** BCP 47 tag for <html lang> and for Intl date/number formatting. */
export function langLocale(lang: Lang): string {
  return lang === "zh" ? "zh-CN" : "en-US";
}

export type TranslateVars = Record<string, string | number>;

/** Fills {name} placeholders. Unknown placeholders are left as written. */
export function interpolate(text: string, vars?: TranslateVars): string {
  if (!vars) return text;
  return text.replace(/\{(\w+)\}/g, (whole, key: string) =>
    Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : whole,
  );
}

export function translate(
  dict: Readonly<Record<string, string>>,
  lang: Lang,
  english: string,
  vars?: TranslateVars,
): string {
  const text = lang === "zh" ? dict[english] ?? english : english;
  return interpolate(text, vars);
}
