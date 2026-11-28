import { describe, expect, it } from "vitest";
import { detectInAppBrowser, inAppBrowserAdvice } from "./inAppBrowser";

// Real-shaped user agents. Only the app's own marker matters.
const wechatIphone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 MicroMessenger/8.0.54(0x18003622) NetType/WIFI Language/zh_CN";
const wechatAndroid =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8 Build/UQ1A; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/126.0.6478.188 Mobile Safari/537.36 XWEB/1260117 MMWEBSDK/20240404 MMWEBID/1234 MicroMessenger/8.0.49.2600(0x28003133) WeChat/arm64 Weixin NetType/WIFI Language/zh_CN ABI/arm64";
const safariIphone =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
const chromeDesktop =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

describe("detectInAppBrowser", () => {
  it("recognises WeChat on an iPhone and on Android", () => {
    expect(detectInAppBrowser(wechatIphone)?.key).toBe("wechat");
    expect(detectInAppBrowser(wechatAndroid)?.key).toBe("wechat");
  });

  it("leaves real browsers alone", () => {
    expect(detectInAppBrowser(safariIphone)).toBeNull();
    expect(detectInAppBrowser(chromeDesktop)).toBeNull();
  });

  it("answers null when there is no user agent to read", () => {
    expect(detectInAppBrowser("")).toBeNull();
    expect(detectInAppBrowser(null)).toBeNull();
    expect(detectInAppBrowser(undefined)).toBeNull();
  });

  it("recognises the other apps that open links themselves", () => {
    expect(detectInAppBrowser(`${safariIphone} QQ/9.0.0`)?.key).toBe("qq");
    expect(detectInAppBrowser(`${safariIphone} Weibo (iPhone15,2__weibo__14.0)`)?.key).toBe("weibo");
    expect(detectInAppBrowser(`${safariIphone} DingTalk/7.0`)?.key).toBe("dingtalk");
    expect(detectInAppBrowser(`${safariIphone} AlipayClient/10.5`)?.key).toBe("alipay");
    expect(detectInAppBrowser(`${safariIphone} Line/14.1.0`)?.key).toBe("line");
    expect(detectInAppBrowser(`${safariIphone} [FBAN/FBIOS;FBAV/480.0]`)?.key).toBe("facebook");
    expect(detectInAppBrowser(`${safariIphone} Instagram 350.0`)?.key).toBe("instagram");
  });

  it("calls a WeChat page WeChat even if another marker is present", () => {
    expect(detectInAppBrowser(`${wechatIphone} QQ/9.0.0`)?.key).toBe("wechat");
  });

  it("does not mistake a word that only contains a marker", () => {
    // "Line/" must start a word: "Trendline/2" and "Outline/1" are not the LINE app.
    expect(detectInAppBrowser(`${chromeDesktop} Trendline/2.0`)).toBeNull();
    expect(detectInAppBrowser(`${chromeDesktop} MQQ/1.0`)).toBeNull();
  });
});

describe("inAppBrowserAdvice", () => {
  it("names WeChat's own menu item, in English and in Chinese", () => {
    const advice = inAppBrowserAdvice({ key: "wechat", name: "WeChat" });
    expect(advice.problem).toContain("WeChat");
    expect(advice.steps).toContain("Open in Browser");
    expect(advice.problemZh).toContain("微信");
    expect(advice.stepsZh).toContain("在浏览器打开");
  });

  it("names the app for any other built-in browser", () => {
    const advice = inAppBrowserAdvice({ key: "instagram", name: "Instagram" });
    expect(advice.problem).toContain("Instagram");
    expect(advice.problemZh).toContain("Instagram");
    expect(advice.steps).toContain("Safari or Chrome");
  });
});
