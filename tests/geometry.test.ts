import { describe, expect, it } from "vitest";
import { placeAtAnchor, placeAtPoint } from "../shared/geometry";

const bounds = { width: 280, height: 600 };
const size = { width: 196, height: 160 };

describe("placeAtPoint", () => {
  it("opens down and right of the cursor when it fits", () => {
    expect(placeAtPoint({ x: 20, y: 100 }, size, bounds)).toEqual({ left: 20, top: 100 });
  });

  it("flips left when it would overflow the right edge", () => {
    expect(placeAtPoint({ x: 250, y: 100 }, size, bounds)).toEqual({ left: 54, top: 100 });
  });

  it("flips up when it would overflow the bottom edge", () => {
    expect(placeAtPoint({ x: 20, y: 550 }, size, bounds)).toEqual({ left: 20, top: 390 });
  });

  it("clamps inside the margin when flipping still overflows", () => {
    expect(placeAtPoint({ x: 100, y: 100 }, { width: 270, height: 160 }, bounds)).toEqual({
      left: 8,
      top: 100,
    });
    expect(placeAtPoint({ x: 20, y: 100 }, { width: 196, height: 590 }, bounds)).toEqual({
      left: 20,
      top: 8,
    });
  });

  it("pins to the margin when the view is smaller than the menu", () => {
    expect(placeAtPoint({ x: 5, y: 5 }, size, { width: 100, height: 100 })).toEqual({
      left: 8,
      top: 8,
    });
  });
});

describe("placeAtAnchor", () => {
  const anchor = { x: 240, y: 100, width: 22, height: 22 };

  it("opens below the anchor, aligned to its right edge when the left would overflow", () => {
    expect(placeAtAnchor(anchor, size, bounds)).toEqual({ left: 66, top: 126 });
  });

  it("opens below, aligned to the anchor's left edge when it fits", () => {
    expect(placeAtAnchor({ ...anchor, x: 20 }, size, bounds)).toEqual({ left: 20, top: 126 });
  });

  it("opens above the anchor rather than covering it near the bottom", () => {
    expect(placeAtAnchor({ ...anchor, y: 500 }, size, bounds)).toEqual({ left: 66, top: 336 });
  });
});
