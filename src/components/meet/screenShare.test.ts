import { createLocalScreenTracks } from "livekit-client";
import { afterEach, expect, it, vi } from "vitest";
import { isSafari, preferNativeScreenCapture, screenShareCaptureOptions, screenSharePublishOptions, updateScreenEncoding } from "./screenShare";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("passes the native preference through LiveKit without imposing an initial size on Safari", async () => {
  const safari = "Mozilla/5.0 (Macintosh; Intel Mac OS X) AppleWebKit Version/27.0 Safari/605.1.15";
  expect(isSafari(safari)).toBe(true);
  const options = screenShareCaptureOptions(safari);
  expect(options.contentHint).toBe("text");
  const getDisplayMedia = vi.fn().mockRejectedValue(new Error("picker dismissed"));
  vi.stubGlobal("navigator", { userAgent: safari, mediaDevices: { getDisplayMedia } });
  await expect(createLocalScreenTracks(options)).rejects.toThrow("picker dismissed");
  expect(getDisplayMedia).toHaveBeenCalledTimes(1);
  expect(getDisplayMedia.mock.calls[0][0].video).toEqual({ resizeMode: { ideal: "none" } });
});

function display(width: number, height: number, maxWidth = width, maxHeight = height) {
  vi.useFakeTimers();
  const source = {
    readyState: "live",
    getSettings: vi.fn(() => ({ width, height })),
    getCapabilities: () => ({ width: { max: maxWidth }, height: { max: maxHeight } }),
    getConstraints: () => ({ frameRate: { max: 15 } }),
    applyConstraints: vi.fn().mockResolvedValue(undefined),
  };
  const cancel = preferNativeScreenCapture(source as unknown as MediaStreamTrack);
  return { source, cancel };
}

it.each([
  [1512, 982, 3024, 1964],
  [1920, 1080, 3840, 2160],
  [960, 1050, 1920, 2100],
  [3008, 1692, 6016, 3384],
])("targets the selected source for a %d × %d Safari track", async (width, height, w, h) => {
  const { source } = display(width, height, w, h);
  await vi.runAllTimersAsync();
  expect(source.applyConstraints).toHaveBeenCalledExactlyOnceWith({
    width: { ideal: w }, height: { ideal: h }, resizeMode: { ideal: "none" }, frameRate: { max: 15 },
  });
});

it("waits past placeholder settings and requests more detail even if the limits look scaled", async () => {
  const { source } = display(1920, 1080);
  source.getSettings.mockReturnValueOnce({ width: 640, height: 480 });
  await vi.advanceTimersByTimeAsync(500);
  expect(source.applyConstraints).not.toHaveBeenCalled();
  await vi.runAllTimersAsync();
  expect(source.applyConstraints).toHaveBeenCalledWith(expect.objectContaining({
    width: { ideal: 3840 }, height: { ideal: 2160 },
  }));
});

it("restores the previous constraints if WebKit silently shrinks the screen", async () => {
  const { source } = display(1512, 982);
  source.getSettings.mockReturnValueOnce({ width: 1512, height: 982 }).mockReturnValue({ width: 640, height: 480 });
  await vi.runAllTimersAsync();
  expect(source.applyConstraints).toHaveBeenCalledTimes(2);
  expect(source.applyConstraints).toHaveBeenLastCalledWith(source.getConstraints());
});

it("leaves an unsupported, ended or superseded stream alone", async () => {
  const rejected = display(1512, 982);
  rejected.source.applyConstraints.mockRejectedValue(new Error("unsupported"));
  await vi.runAllTimersAsync();
  expect(rejected.source.applyConstraints).toHaveBeenCalledTimes(1);
  const ended = display(1512, 982);
  ended.source.readyState = "ended";
  await vi.runAllTimersAsync();
  expect(ended.source.applyConstraints).not.toHaveBeenCalled();
  const replaced = display(1512, 982);
  replaced.cancel();
  await vi.runAllTimersAsync();
  expect(replaced.source.applyConstraints).not.toHaveBeenCalled();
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
