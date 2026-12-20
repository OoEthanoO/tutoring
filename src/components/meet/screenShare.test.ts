import { expect, it } from "vitest";
import { isSafari, screenShareCaptureOptions, screenSharePublishOptions } from "./screenShare";

it("keeps Safari uncapped without losing the text-detail hint", () => {
  const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit Version/27.0 Safari/605.1.15";
  expect(isSafari(safari)).toBe(true);
  expect(screenShareCaptureOptions(safari)).toMatchObject({ contentHint: "detail", resolution: { width: 0, height: 0 } });
});

it("requests QHD outside Safari and prioritizes the text track's resolution", () => {
  expect(screenShareCaptureOptions("AppleWebKit Chrome/142.0.0.0 Safari/537.36").resolution)
    .toEqual({ width: 2560, height: 1440, frameRate: 15 });
  expect(screenSharePublishOptions).toMatchObject({
    screenShareEncoding: { maxBitrate: 6_000_000, maxFramerate: 15 },
    simulcast: false,
    degradationPreference: "maintain-resolution",
  });
});
