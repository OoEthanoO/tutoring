// Chat and social apps open links in their own built-in browser. Signing in works
// there, but anything that leaves the site and comes back does not: the app hands
// the outside link (Discord's authorization page) to the phone's real browser,
// which has none of this browser's cookies, so the sign-in and the connection
// attempt are both missing when Discord sends the person back. Parents mostly
// arrive this way from WeChat. Pure, so the banner and its tests share it.

export type InAppBrowser = {
  key: "wechat" | "qq" | "weibo" | "dingtalk" | "alipay" | "line" | "facebook" | "instagram";
  /** The app's name as people know it. */
  name: string;
};

// Each app marks its built-in browser in the user agent. Checked in order:
// WeChat first, since QQ's own marker can also appear beside it.
const MARKERS: [RegExp, InAppBrowser][] = [
  [/MicroMessenger/i, { key: "wechat", name: "WeChat" }],
  [/\bQQ\//i, { key: "qq", name: "QQ" }],
  [/Weibo/i, { key: "weibo", name: "Weibo" }],
  [/DingTalk/i, { key: "dingtalk", name: "DingTalk" }],
  [/AlipayClient/i, { key: "alipay", name: "Alipay" }],
  [/\bLine\//i, { key: "line", name: "LINE" }],
  [/FBAN|FBAV|FB_IAB/i, { key: "facebook", name: "Facebook" }],
  [/Instagram/i, { key: "instagram", name: "Instagram" }],
];

/** The app whose built-in browser this is, or null for a normal browser. */
export const detectInAppBrowser = (userAgent: string | null | undefined): InAppBrowser | null => {
  const text = userAgent ?? "";
  if (!text) return null;
  for (const [pattern, browser] of MARKERS) {
    if (pattern.test(text)) return browser;
  }
  return null;
};

export type InAppBrowserAdvice = {
  /** What is wrong, in one sentence. */
  problem: string;
  /** How to get to a real browser. */
  steps: string;
  /** The same two lines in Chinese: most parents who arrive from WeChat read it first. */
  problemZh: string;
  stepsZh: string;
};

/** What to tell someone in an app's built-in browser. WeChat names its own menu item. */
export const inAppBrowserAdvice = (browser: InAppBrowser): InAppBrowserAdvice => {
  if (browser.key === "wechat") {
    return {
      problem: "You are in WeChat's built-in browser, where connecting Discord does not work.",
      steps:
        "Tap ··· at the top right, choose \"Open in Browser\", then sign in there and connect Discord. Or copy the link and paste it into Safari or Chrome.",
      problemZh: "您正在使用微信内置浏览器，在这里无法连接 Discord。",
      stepsZh: "请点击右上角的 ···，选择“在浏览器打开”，在浏览器中重新登录后再连接 Discord。也可以复制链接，粘贴到 Safari 或 Chrome 中打开。",
    };
  }
  return {
    problem: `You are in ${browser.name}'s built-in browser, where connecting Discord does not work.`,
    steps:
      "Open this page in Safari or Chrome instead (look for \"Open in Browser\" in the menu, or copy the link), then sign in there and connect Discord.",
    problemZh: `您正在使用 ${browser.name} 的内置浏览器，在这里无法连接 Discord。`,
    stepsZh: "请在 Safari 或 Chrome 中打开本页面（在菜单中选择“在浏览器打开”，或复制链接），重新登录后再连接 Discord。",
  };
};
