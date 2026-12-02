import { describe, expect, it } from "vitest";
import { isAppRequest } from "./appClient";

describe("isAppRequest", () => {
  it("knows the iOS app by URLSession's default User-Agent", () => {
    expect(isAppRequest("YanLearn/1 CFNetwork/3860.100.1 Darwin/27.2.0")).toBe(true);
  });
  it("never takes a browser or an empty header for the app", () => {
    expect(isAppRequest("Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1")).toBe(false);
    expect(isAppRequest("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36")).toBe(false);
    expect(isAppRequest(null)).toBe(false);
    expect(isAppRequest("")).toBe(false);
  });
});
