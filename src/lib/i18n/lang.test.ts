import { describe, expect, it } from "vitest";
import { interpolate, pickLang, translate } from "./lang";

describe("pickLang", () => {
  it("prefers the saved choice", () => {
    expect(pickLang("en", "zh-CN,zh;q=0.9")).toBe("en");
    expect(pickLang("zh", "en-US")).toBe("zh");
  });
  it("falls back to the browser's first language", () => {
    expect(pickLang(undefined, "zh-CN,zh;q=0.9,en;q=0.8")).toBe("zh");
    expect(pickLang(null, "zh-TW")).toBe("zh");
    expect(pickLang(undefined, "en-CA,en;q=0.9,zh;q=0.8")).toBe("en");
    expect(pickLang("fr", null)).toBe("en");
  });
});

describe("translate", () => {
  const dict = { "Hello, {name}!": "{name}，你好！" };
  it("looks up Chinese and fills placeholders", () => {
    expect(translate(dict, "zh", "Hello, {name}!", { name: "Ethan" })).toBe("Ethan，你好！");
  });
  it("keeps English for English and for missing keys", () => {
    expect(translate(dict, "en", "Hello, {name}!", { name: "Ethan" })).toBe("Hello, Ethan!");
    expect(translate(dict, "zh", "Missing")).toBe("Missing");
  });
  it("leaves unknown placeholders alone", () => {
    expect(interpolate("{a} {b}", { a: 1 })).toBe("1 {b}");
  });
});
