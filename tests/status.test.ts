import { describe, expect, it } from "vitest";
import { NATIVE_DOTS, dotStyle, isLightSurface, worstIndicator } from "../shared/status";

const dark = { foregroundMuted: "#A1A5A4", surface0: "#181B1A" };
const light = { foregroundMuted: "#71717a", surface0: "#ffffff" };

describe("worstIndicator", () => {
  it("ranks needs input and attention over failed over running", () => {
    expect(worstIndicator("running", "failed")).toBe("failed");
    expect(worstIndicator("failed", "attention")).toBe("attention");
    expect(worstIndicator("failed", "needs_input")).toBe("needs_input");
    expect(worstIndicator("running", null)).toBe("running");
    expect(worstIndicator(null, "running")).toBe("running");
  });

  it("ranks waiting below running and above done", () => {
    expect(worstIndicator("waiting", "running")).toBe("running");
    expect(worstIndicator("waiting", "failed")).toBe("failed");
    expect(worstIndicator("done", "waiting")).toBe("waiting");
    expect(worstIndicator("waiting", null)).toBe("waiting");
  });

  it("prefers needs input over attention", () => {
    expect(worstIndicator("attention", "needs_input")).toBe("needs_input");
    expect(worstIndicator("needs_input", "attention")).toBe("needs_input");
  });

  it("never surfaces done", () => {
    expect(worstIndicator("done", null)).toBeNull();
    expect(worstIndicator(null, "done")).toBeNull();
    expect(worstIndicator("done", "done")).toBeNull();
    expect(worstIndicator("done", "running")).toBe("running");
  });
});

describe("isLightSurface", () => {
  it("detects light and dark hex colors", () => {
    expect(isLightSurface("#ffffff")).toBe(true);
    expect(isLightSurface("#fff")).toBe(true);
    expect(isLightSurface("#181B1A")).toBe(false);
  });

  it("treats colors it cannot parse as dark", () => {
    expect(isLightSurface("rgb(255,255,255)")).toBe(false);
  });
});

describe("dotStyle", () => {
  it("maps running to the native blue with a spinning ring", () => {
    expect(dotStyle("running", dark)).toEqual({
      color: NATIVE_DOTS.dark.running,
      ring: true,
      glyph: null,
      opacity: 1,
    });
    expect(NATIVE_DOTS.dark.running).toBe("#5caaf6");
  });

  it("maps waiting to the native blue with a still dashed ring", () => {
    expect(dotStyle("waiting", dark)).toEqual({
      color: NATIVE_DOTS.dark.running,
      ring: false,
      glyph: "dashed",
      opacity: 1,
    });
  });

  it("maps needs input to the native amber with an alert glyph", () => {
    expect(dotStyle("needs_input", dark)).toEqual({
      color: "#db932e",
      ring: false,
      glyph: "alert",
      opacity: 1,
    });
  });

  it("maps attention to the native green dot, as Paseo's own sidebar does", () => {
    expect(dotStyle("attention", dark)).toEqual({
      color: "#35c264",
      ring: false,
      glyph: null,
      opacity: 1,
    });
  });

  it("maps failed to the native red", () => {
    expect(dotStyle("failed", dark)).toEqual({
      color: "#f7796d",
      ring: false,
      glyph: null,
      opacity: 1,
    });
  });

  it("maps done to the muted foreground", () => {
    expect(dotStyle("done", dark)).toEqual({
      color: dark.foregroundMuted,
      ring: false,
      glyph: null,
      opacity: 0.45,
    });
  });

  it("uses the light native band on a light surface", () => {
    expect(dotStyle("running", light).color).toBe(NATIVE_DOTS.light.running);
    expect(dotStyle("failed", light).color).toBe(NATIVE_DOTS.light.danger);
    expect(dotStyle("needs_input", light).color).toBe(NATIVE_DOTS.light.warning);
    expect(dotStyle("attention", light).color).toBe(NATIVE_DOTS.light.success);
  });
});
