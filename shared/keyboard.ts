export interface NavRow {
  key: string;
  parentKey: string | null;
  expandable: boolean;
  expanded: boolean;
}

export type NavKey = "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight" | "Home" | "End";

export type NavAction =
  | { type: "focus"; key: string }
  | { type: "toggle"; key: string; expanded: boolean }
  | null;

/** Tree keyboard navigation over the visible, focusable rows. */
export function navigate(rows: readonly NavRow[], current: string | null, key: NavKey): NavAction {
  if (rows.length === 0) return null;
  const index = rows.findIndex((row) => row.key === current);
  const focus = (row: NavRow | undefined): NavAction => (row ? { type: "focus", key: row.key } : null);
  if (index < 0) return focus(rows[0]);
  const row = rows[index] as NavRow;
  switch (key) {
    case "ArrowDown":
      return focus(rows[index + 1]);
    case "ArrowUp":
      return focus(rows[index - 1]);
    case "Home":
      return focus(rows[0]);
    case "End":
      return focus(rows[rows.length - 1]);
    case "ArrowRight": {
      if (row.expandable && !row.expanded) return { type: "toggle", key: row.key, expanded: true };
      const next = rows[index + 1];
      return row.expanded && next?.parentKey === row.key ? focus(next) : null;
    }
    case "ArrowLeft": {
      if (row.expandable && row.expanded) return { type: "toggle", key: row.key, expanded: false };
      return row.parentKey === null ? null : focus(rows.find((item) => item.key === row.parentKey));
    }
  }
}

/** A focus this soon after a pointer press came from the press. */
export const POINTER_FOCUS_MS = 300;

/**
 * Whether a row focus came from the keyboard (Tab, Shift+Tab), so the focus ring should show.
 * Focus the view moves itself keeps whatever mode was active.
 */
export function focusFromKeyboard(input: {
  now: number;
  pointerDownAt: number;
  programmatic: boolean;
}): boolean {
  return !input.programmatic && input.now - input.pointerDownAt > POINTER_FOCUS_MS;
}

export interface ShortcutInput {
  key: string;
  metaKey: boolean;
  ctrlKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
}

/** Paseo's Find keystroke: Command+F on macOS, Control+F elsewhere. */
export function isFindShortcut(event: ShortcutInput, isMac: boolean): boolean {
  const primary = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
  return primary && !event.shiftKey && !event.altKey && event.key.toLowerCase() === "f";
}

/**
 * A key in a popover menu: the item index to focus, the field above the list, "close", or null to
 * leave the key alone. `at` is the focused item's index, -1 when none has focus.
 */
export function menuStep(input: {
  count: number;
  at: number;
  key: string;
  /** A text field sits above the items; ArrowUp from the first item goes to it. */
  field: boolean;
}): number | "field" | "close" | null {
  const { count, at, key, field } = input;
  if (key === "Tab") return "close";
  if (count === 0) return null;
  if (key === "ArrowDown") return at < 0 ? 0 : (at + 1) % count;
  if (key === "ArrowUp") {
    if (at === 0 && field) return "field";
    return at <= 0 ? count - 1 : at - 1;
  }
  if (key === "Home") return 0;
  if (key === "End") return count - 1;
  return null;
}
