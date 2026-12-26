import { describe, expect, it } from "vitest";
import { matchesVideoSignature } from "./video-format";

const bytes = (...values: number[]) => new Uint8Array(values);
const ftyp = (brand: string) => bytes(
  0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70,
  ...Array.from(brand).map((character) => character.charCodeAt(0)),
);

describe("matchesVideoSignature", () => {
  it("accepts common MP4 brands", () => {
    expect(matchesVideoSignature(ftyp("isom"), "video/mp4")).toBe(true);
    expect(matchesVideoSignature(ftyp("mp42"), "video/mp4")).toBe(true);
  });

  it("accepts QuickTime MOV and rejects it as MP4", () => {
    expect(matchesVideoSignature(ftyp("qt  "), "video/quicktime")).toBe(true);
    expect(matchesVideoSignature(ftyp("qt  "), "video/mp4")).toBe(false);
  });

  it("accepts WebM EBML signature", () => {
    expect(matchesVideoSignature(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x93, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81), "video/webm")).toBe(true);
  });

  it("rejects mismatched, malformed, and truncated signatures", () => {
    expect(matchesVideoSignature(ftyp("isom"), "video/webm")).toBe(false);
    expect(matchesVideoSignature(ftyp("qt  "), "video/mp4")).toBe(false);
    expect(matchesVideoSignature(bytes(0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70), "video/mp4")).toBe(false);
    expect(matchesVideoSignature(bytes(0x1a, 0x45, 0xdf, 0xa3), "video/webm")).toBe(false);
    expect(matchesVideoSignature(bytes(...Array(12).fill(0)), "video/mp4")).toBe(false);
  });
});
