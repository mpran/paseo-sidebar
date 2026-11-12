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
