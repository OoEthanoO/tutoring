// Every t("…") call with a literal string must have a Chinese translation,
// and each translation must keep the same {placeholders} as its English key.
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { zh } from "./dictionary";

const SRC = path.resolve(__dirname, "../..");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return name === "generated" ? [] : sourceFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

// t("…"), t('…') and t(`…`) without ${}; JSON.parse undoes escapes in "…".
const CALL = /(?<![\w.])t\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`([^`$\\]*)`)/g;

function usedKeys(): Map<string, string> {
  const keys = new Map<string, string>();
  for (const file of sourceFiles(SRC)) {
    const text = readFileSync(file, "utf8");
    if (!text.includes("useI18n") && !text.includes("getServerT")) continue;
    for (const match of text.matchAll(CALL)) {
      const key =
        match[1] !== undefined
          ? (JSON.parse(`"${match[1]}"`) as string)
          : match[2] !== undefined
            ? match[2].replace(/\\'/g, "'")
            : match[3];
      keys.set(key, path.relative(SRC, file));
    }
  }
  return keys;
}

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe("Chinese dictionary", () => {
  it("translates every literal t() key", () => {
    const missing = [...usedKeys()].filter(([key]) => !(key in zh)).map(([key, file]) => `${file}: ${key}`);
    expect(missing).toEqual([]);
  });
  it("keeps placeholders and has no empty values", () => {
    const bad = Object.entries(zh)
      .filter(([en, cn]) => !cn.trim() || placeholders(en).join() !== placeholders(cn).join())
      .map(([en]) => en);
    expect(bad).toEqual([]);
  });
});
