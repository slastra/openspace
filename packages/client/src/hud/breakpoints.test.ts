import { describe, expect, it } from "vitest";
import { MEDIA, expandMedia } from "./breakpoints.js";

describe("expandMedia", () => {
  it("swaps a breakpoint name for its query", () => {
    expect(expandMedia("(--short)")).toBe("(max-height: 500px)");
    expect(expandMedia("(--narrow)")).toBe("(max-width: 719px) and (min-height: 501px)");
  });

  it("expands names inside a longer query", () => {
    expect(expandMedia("(--narrow) and (--touch)")).toBe(`${MEDIA.narrow} and ${MEDIA.touch}`);
    expect(expandMedia("(--crowded), (--short)")).toBe("(max-width: 1080px), (max-height: 500px)");
  });

  it("leaves ordinary queries alone", () => {
    expect(expandMedia("(hover: hover)")).toBe("(hover: hover)");
  });

  it("makes the portrait and landscape layouts exclusive", () => {
    expect(MEDIA.narrow).toContain("min-height: 501px");
    expect(MEDIA.short).toContain("max-height: 500px");
  });

  it("rejects an unknown name", () => {
    expect(() => expandMedia("(--phone)")).toThrow(/Unknown breakpoint/);
  });

  it("rejects a list breakpoint combined with anything else", () => {
    expect(expandMedia("(--compact)")).toBe(MEDIA.compact);
    expect(() => expandMedia("(--compact) and (--touch)")).toThrow(/only be used on its own/);
  });
});
