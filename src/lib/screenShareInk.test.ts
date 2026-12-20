import { describe, expect, it } from "vitest";
import { inkPoint, readInkMessage, sampleInk, videoContentBox } from "./screenShareInk";

describe("screen-share ink", () => {
  it("fits matching coordinates into differently letterboxed displays", () => {
    expect(videoContentBox(500, 500, 1600, 900)).toEqual({ left: 0, top: 109.375, width: 500, height: 281.25 });
    expect(videoContentBox(1000, 500, 500, 1000)).toEqual({ left: 375, top: 0, width: 250, height: 500 });
    expect(videoContentBox(500, 500, 0, 0)).toBeNull();
    expect(inkPoint(250, 140.625, 500, 281.25)).toEqual([5000, 5000]);
    expect(inkPoint(-20, 300, 500, 281.25)).toEqual([0, 10000]);
  });
  it("validates bounded track-scoped packets", () => {
    const valid = { kind: "stroke", feed: "TR_test123", stroke: { id: "some-stroke-id", color: "#facc15", points: [0, 10000, 55, 1000] } };
    expect(readInkMessage(valid)).toEqual(valid);
    expect(readInkMessage({ ...valid, feed: "oops?anything" })).toBeNull();
    expect(readInkMessage({ ...valid, stroke: { ...valid.stroke, points: [-1, 0] } })).toBeNull();
    expect(readInkMessage({ ...valid, kind: "preview", stroke: { ...valid.stroke, points: Array(98).fill(0) } })).toBeNull();
    expect(readInkMessage({ kind: "erase", feed: valid.feed, ids: [valid.stroke.id] })).toEqual({ kind: "erase", feed: valid.feed, ids: [valid.stroke.id] });
  });
  it("keeps both ends of a sampled stroke", () => {
    expect(sampleInk([0, 0, 1, 2, 3, 4, 5, 6, 8, 9], 3)).toEqual([0, 0, 3, 4, 8, 9]);
  });
});
