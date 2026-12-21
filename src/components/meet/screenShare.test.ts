import { expect, it, vi } from "vitest";
import { isSafari, screenShareCaptureOptions, screenSharePublishOptions, updateScreenEncoding } from "./screenShare";

it("keeps Safari uncapped without losing the text hint", () => {
  const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit Version/27.0 Safari/605.1.15";
  expect(isSafari(safari)).toBe(true);
  expect(screenShareCaptureOptions(safari)).toMatchObject({ contentHint: "text", resolution: { width: 0, height: 0 } });
});

it("requests 4K outside Safari and prioritizes the text track's resolution", () => {
  expect(screenShareCaptureOptions("AppleWebKit Chrome/142.0.0.0 Safari/537.36").resolution)
    .toEqual({ width: 3840, height: 2160, frameRate: 15 });
  expect(screenSharePublishOptions(1)).toMatchObject({
    screenShareEncoding: { maxBitrate: 16_000_000, maxFramerate: 15, priority: "high" },
    simulcast: false,
    degradationPreference: "maintain-resolution",
  });
});

it("budgets screen traffic across connections and trades frames for text detail", () => {
  expect(screenSharePublishOptions(0)).toEqual(screenSharePublishOptions(1));
  expect(screenSharePublishOptions(16).screenShareEncoding)
    .toMatchObject({maxBitrate: 3_500_000, maxFramerate: 6});
  for (const viewers of [4, 8, 16, 17, 32]) {
    const encoding = screenSharePublishOptions(viewers).screenShareEncoding!;
    expect(encoding.maxBitrate * viewers).toBeLessThanOrEqual(56_000_000);
  }
});

it("retunes the existing sender on joins and leaves without changing other parameters", async () => {
  const params = { transactionId: "test", encodings: [{active:true, rid:"f", maxBitrate:16_000_000, maxFramerate:15}] };
  const setParameters = vi.fn();
  const sender = {getParameters: () => params, setParameters} as unknown as RTCRtpSender;
  await updateScreenEncoding(sender,16);
  expect(setParameters).toHaveBeenCalledWith({ transactionId:"test", encodings:[
    {active:true,rid:"f",maxBitrate:3_500_000,maxFramerate:6},
  ]});
  await updateScreenEncoding(sender,16);
  expect(setParameters).toHaveBeenCalledTimes(1);
  await updateScreenEncoding(sender,2);
  expect(params.encodings[0].maxBitrate).toBe(16_000_000);
  params.encodings[0].active = false;
  await updateScreenEncoding(sender,16);
  expect(setParameters).toHaveBeenCalledTimes(2);
});
