import { describe, expect, it } from "vitest";
import {
  POINTER_FOCUS_MS,
  type NavRow,
  focusFromKeyboard,
  isFindShortcut,
  menuStep,
  navigate,
} from "../shared/keyboard";

// folder a (expanded)
//   project p (collapsed)
//   folder b (expanded, empty -> its empty row is not focusable and not listed)
// project q (expanded)
//   workspace w (leaf)
const rows: NavRow[] = [
  { key: "a", parentKey: null, expandable: true, expanded: true },
  { key: "p", parentKey: "a", expandable: true, expanded: false },
  { key: "b", parentKey: "a", expandable: true, expanded: true },
  { key: "q", parentKey: null, expandable: true, expanded: true },
  { key: "w", parentKey: "q", expandable: false, expanded: false },
];

describe("navigate", () => {
  it("moves focus down and up, stopping at the ends", () => {
    expect(navigate(rows, "a", "ArrowDown")).toEqual({ type: "focus", key: "p" });
    expect(navigate(rows, "p", "ArrowUp")).toEqual({ type: "focus", key: "a" });
    expect(navigate(rows, "a", "ArrowUp")).toBeNull();
    expect(navigate(rows, "w", "ArrowDown")).toBeNull();
  });

  it("jumps to the first and last row", () => {
    expect(navigate(rows, "b", "Home")).toEqual({ type: "focus", key: "a" });
    expect(navigate(rows, "b", "End")).toEqual({ type: "focus", key: "w" });
  });

  it("expands a collapsed row on ArrowRight", () => {
    expect(navigate(rows, "p", "ArrowRight")).toEqual({ type: "toggle", key: "p", expanded: true });
  });

  it("moves to the first child of an expanded row on ArrowRight", () => {
    expect(navigate(rows, "a", "ArrowRight")).toEqual({ type: "focus", key: "p" });
    expect(navigate(rows, "q", "ArrowRight")).toEqual({ type: "focus", key: "w" });
  });

  it("does nothing on ArrowRight for an expanded row without visible children or a leaf", () => {
    expect(navigate(rows, "b", "ArrowRight")).toBeNull();
    expect(navigate(rows, "w", "ArrowRight")).toBeNull();
  });

  it("collapses an expanded row on ArrowLeft", () => {
    expect(navigate(rows, "a", "ArrowLeft")).toEqual({ type: "toggle", key: "a", expanded: false });
  });

  it("moves to the parent of a collapsed row or leaf on ArrowLeft", () => {
    expect(navigate(rows, "p", "ArrowLeft")).toEqual({ type: "focus", key: "a" });
    expect(navigate(rows, "w", "ArrowLeft")).toEqual({ type: "focus", key: "q" });
  });

  it("does nothing on ArrowLeft for a collapsed top-level row", () => {
    const collapsed: NavRow[] = [{ key: "x", parentKey: null, expandable: true, expanded: false }];
    expect(navigate(collapsed, "x", "ArrowLeft")).toBeNull();
  });

  it("focuses the first row when nothing is focused", () => {
    expect(navigate(rows, null, "ArrowDown")).toEqual({ type: "focus", key: "a" });
    expect(navigate(rows, "missing", "ArrowUp")).toEqual({ type: "focus", key: "a" });
    expect(navigate([], null, "ArrowDown")).toBeNull();
  });
});

describe("focusFromKeyboard", () => {
  it("treats focus with no recent pointer press as keyboard focus, e.g. Tab", () => {
    expect(focusFromKeyboard({ now: 10_000, pointerDownAt: 0, programmatic: false })).toBe(true);
  });

  it("treats focus right after a pointer press as pointer focus", () => {
    expect(focusFromKeyboard({ now: 10_000, pointerDownAt: 10_000 - 5, programmatic: false })).toBe(
      false,
    );
  });

  it("counts focus as keyboard again once the pointer press is old", () => {
    const pointerDownAt = 10_000 - POINTER_FOCUS_MS - 1;
    expect(focusFromKeyboard({ now: 10_000, pointerDownAt, programmatic: false })).toBe(true);
  });

  it("ignores focus the view moved itself", () => {
    expect(focusFromKeyboard({ now: 10_000, pointerDownAt: 0, programmatic: true })).toBe(false);
  });
});

describe("isFindShortcut", () => {
  const press = (key: string, modifiers: Partial<Record<"metaKey" | "ctrlKey" | "shiftKey" | "altKey", boolean>> = {}) => ({
    key,
    metaKey: false,
    ctrlKey: false,
    shiftKey: false,
    altKey: false,
    ...modifiers,
  });

  it("is Command+F on macOS", () => {
    expect(isFindShortcut(press("f", { metaKey: true }), true)).toBe(true);
    expect(isFindShortcut(press("F", { metaKey: true }), true)).toBe(true);
    // Control+F moves the caret forward in macOS text fields.
    expect(isFindShortcut(press("f", { ctrlKey: true }), true)).toBe(false);
  });

  it("is Control+F elsewhere", () => {
    expect(isFindShortcut(press("f", { ctrlKey: true }), false)).toBe(true);
    expect(isFindShortcut(press("f", { metaKey: true }), false)).toBe(false);
  });

  it("ignores other keys and extra modifiers", () => {
    expect(isFindShortcut(press("g", { metaKey: true }), true)).toBe(false);
    expect(isFindShortcut(press("f", { metaKey: true, shiftKey: true }), true)).toBe(false);
    expect(isFindShortcut(press("f", { metaKey: true, altKey: true }), true)).toBe(false);
    expect(isFindShortcut(press("f"), true)).toBe(false);
  });
});

describe("menuStep", () => {
  it("moves down and up through the items, wrapping at the ends", () => {
    expect(menuStep({ count: 3, at: 0, key: "ArrowDown", field: false })).toBe(1);
    expect(menuStep({ count: 3, at: 2, key: "ArrowDown", field: false })).toBe(0);
    expect(menuStep({ count: 3, at: 0, key: "ArrowUp", field: false })).toBe(2);
    expect(menuStep({ count: 3, at: 1, key: "ArrowUp", field: false })).toBe(0);
  });

  it("starts from the first or last item when none has focus", () => {
    expect(menuStep({ count: 3, at: -1, key: "ArrowDown", field: false })).toBe(0);
    expect(menuStep({ count: 3, at: -1, key: "ArrowUp", field: false })).toBe(2);
  });

  it("goes up from the first item to the field above the list", () => {
    expect(menuStep({ count: 3, at: 0, key: "ArrowUp", field: true })).toBe("field");
  });

  it("jumps to the ends with Home and End, and closes on Tab", () => {
    expect(menuStep({ count: 3, at: 1, key: "Home", field: true })).toBe(0);
    expect(menuStep({ count: 3, at: 1, key: "End", field: true })).toBe(2);
    expect(menuStep({ count: 3, at: 1, key: "Tab", field: false })).toBe("close");
  });

  it("ignores other keys and empty lists", () => {
    expect(menuStep({ count: 3, at: 1, key: "a", field: false })).toBeNull();
    expect(menuStep({ count: 0, at: -1, key: "ArrowDown", field: true })).toBeNull();
  });
});
