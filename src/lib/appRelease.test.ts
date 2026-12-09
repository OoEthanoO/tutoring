import { describe, expect, it } from "vitest";
import { phoneKind, selectAndroidApp } from "./appRelease";

const base = "https://github.com/OoEthanoO/tutoring/releases/download";

const apk = (version: string) => ({
  name: `YanLearn-${version}.apk`,
  browser_download_url: `${base}/android-v${version}/YanLearn-${version}.apk`,
  size: 24_000_000,
});

describe("selectAndroidApp", () => {
  it("takes the newest Android release and skips the Recorder's", () => {
    const releases = [
      { tag_name: "recorder-v0.9.0", assets: [{ name: "x.exe", browser_download_url: `${base}/recorder-v0.9.0/x.exe`, size: 1 }] },
      { tag_name: "android-v1.0.1", assets: [apk("1.0.1")] },
      { tag_name: "android-v1.0.0", assets: [apk("1.0.0")] },
    ];
    expect(selectAndroidApp(releases)).toEqual({
      version: "1.0.1",
      url: `${base}/android-v1.0.1/YanLearn-1.0.1.apk`,
      size: 24_000_000,
    });
  });

  it("skips drafts, prereleases and releases without an APK", () => {
    const releases = [
      { tag_name: "android-v1.2.0", draft: true, assets: [apk("1.2.0")] },
      { tag_name: "android-v1.1.0", prerelease: true, assets: [apk("1.1.0")] },
      { tag_name: "android-v1.0.2", assets: [] },
      { tag_name: "android-v1.0.1", assets: [apk("1.0.1")] },
    ];
    expect(selectAndroidApp(releases)?.version).toBe("1.0.1");
  });

  it("refuses an APK hosted anywhere else", () => {
    const releases = [
      { tag_name: "android-v1.0.0", assets: [{ name: "a.apk", browser_download_url: "https://example.com/a.apk", size: 1 }] },
    ];
    expect(selectAndroidApp(releases)).toBeNull();
  });

  it("returns null when there is nothing, or GitHub sent an error", () => {
    expect(selectAndroidApp([])).toBeNull();
    expect(selectAndroidApp({ message: "rate limited" })).toBeNull();
  });
});

describe("phoneKind", () => {
  it("tells Android, iPhone and iPad from a computer", () => {
    expect(phoneKind("Mozilla/5.0 (Linux; Android 15; Pixel 9) Chrome/131 Mobile")).toBe("android");
    expect(phoneKind("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari/604.1")).toBe("ios");
    expect(phoneKind("Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X) Safari/604.1")).toBe("ios");
    expect(phoneKind("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15")).toBeNull();
    expect(phoneKind(null)).toBeNull();
  });
});
