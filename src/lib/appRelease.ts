// Where people get the YanLearn app: the App Store for iPhone and iPad, and a
// signed APK for Android, published as an `android-v*` release of this repository
// (see Android/README.md in the yanlearn-app repository). The /app page uses both.

export const appStoreUrl = "https://apps.apple.com/app/yanlearn/id6840799471";

const releasesApiUrl =
  "https://api.github.com/repos/OoEthanoO/tutoring/releases?per_page=30";
const androidAssetUrlPrefix =
  "https://github.com/OoEthanoO/tutoring/releases/download/android-v";

export type AndroidApp = { version: string; url: string; size: number };

type Release = {
  tag_name?: unknown;
  draft?: unknown;
  prerelease?: unknown;
  assets?: unknown;
};

type Asset = { name?: unknown; browser_download_url?: unknown; size?: unknown };

/**
 * The newest published Android release in GitHub's list (newest first), or null
 * when there is none yet. The Recorder's releases share the list and are skipped.
 */
export const selectAndroidApp = (releases: unknown): AndroidApp | null => {
  if (!Array.isArray(releases)) return null;
  for (const release of releases as Release[]) {
    if (!release || typeof release.tag_name !== "string") continue;
    if (!release.tag_name.startsWith("android-v")) continue;
    if (release.draft === true || release.prerelease === true) continue;
    if (!Array.isArray(release.assets)) continue;
    const apk = (release.assets as Asset[]).find(
      (asset) =>
        typeof asset?.name === "string" &&
        asset.name.endsWith(".apk") &&
        typeof asset.browser_download_url === "string" &&
        asset.browser_download_url.startsWith(androidAssetUrlPrefix)
    );
    if (!apk) continue;
    return {
      version: release.tag_name.replace(/^android-v/, ""),
      url: apk.browser_download_url as string,
      size: typeof apk.size === "number" ? apk.size : 0,
    };
  }
  return null;
};

export const getAndroidApp = async (): Promise<AndroidApp | null> => {
  try {
    const response = await fetch(releasesApiUrl, {
      headers: {
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
      },
      next: { revalidate: 300 },
    });
    if (!response.ok) return null;
    return selectAndroidApp(await response.json());
  } catch {
    return null;
  }
};

export type PhoneKind = "ios" | "android" | null;

/** Which phone or tablet a browser is running on, from its User-Agent; null for a computer. */
export const phoneKind = (userAgent: string | null): PhoneKind => {
  const text = userAgent ?? "";
  if (/Android/i.test(text)) return "android";
  if (/iPhone|iPad|iPod/i.test(text)) return "ios";
  return null;
};
