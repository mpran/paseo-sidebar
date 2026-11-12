export interface Point {
  x: number;
  y: number;
}
export interface Size {
  width: number;
  height: number;
}
export interface Rect extends Point, Size {}

export const POPOVER_MARGIN = 8;
const ANCHOR_GAP = 4;

function clamp(value: number, size: number, limit: number, margin: number): number {
  return Math.min(Math.max(value, margin), Math.max(margin, limit - size - margin));
}

/** A popover opened at the cursor: flips left/up when it would overflow, then clamps. */
export function placeAtPoint(
  point: Point,
  size: Size,
  bounds: Size,
  margin = POPOVER_MARGIN,
): { left: number; top: number } {
  let left = point.x;
  let top = point.y;
  if (left + size.width > bounds.width - margin) left = point.x - size.width;
  if (top + size.height > bounds.height - margin) top = point.y - size.height;
  return {
    left: clamp(left, size.width, bounds.width, margin),
    top: clamp(top, size.height, bounds.height, margin),
  };
}

/** A popover opened from a button: below it, or above it when there is no room below. */
export function placeAtAnchor(
  anchor: Rect,
  size: Size,
  bounds: Size,
  margin = POPOVER_MARGIN,
): { left: number; top: number } {
  let left = anchor.x;
  if (left + size.width > bounds.width - margin) left = anchor.x + anchor.width - size.width;
  let top = anchor.y + anchor.height + ANCHOR_GAP;
  if (top + size.height > bounds.height - margin) top = anchor.y - ANCHOR_GAP - size.height;
  return {
    left: clamp(left, size.width, bounds.width, margin),
    top: clamp(top, size.height, bounds.height, margin),
  };
}
