import { defineSettings, settingsRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const FOLDER_NAME_MAX = 80;

const folderSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Enter a folder name").max(FOLDER_NAME_MAX),
  parentId: z.string().nullable(),
  pinnedAt: z.string().nullable().default(null),
});

const layoutShape = z.object({
  folders: z.array(folderSchema).default([]),
  placements: z.record(z.string(), z.string()).default({}),
});

export type Folder = z.output<typeof folderSchema>;
export type Layout = z.output<typeof layoutShape>;

export const EMPTY_LAYOUT: Layout = { folders: [], placements: {} };

export function validateName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length === 0) return "Name can't be blank";
  if (trimmed.length > FOLDER_NAME_MAX)
    return `Too long: ${trimmed.length}/${FOLDER_NAME_MAX} characters`;
  return null;
}

export function validateLayout(layout: Layout): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const folder of layout.folders) {
    if (ids.has(folder.id)) issues.push(`Duplicate folder id ${folder.id}`);
    ids.add(folder.id);
  }
  for (const folder of layout.folders) {
    if (folder.parentId !== null && !ids.has(folder.parentId))
      issues.push(`Folder ${folder.id} has a missing parent ${folder.parentId}`);
  }
  for (const [projectKey, folderId] of Object.entries(layout.placements)) {
    if (!ids.has(folderId))
      issues.push(`Project ${projectKey} is placed in a missing folder ${folderId}`);
  }
  const parentOf = new Map(layout.folders.map((folder) => [folder.id, folder.parentId]));
  for (const folder of layout.folders) {
    const seen = new Set<string>();
    let current: string | null = folder.id;
    while (current !== null) {
      if (seen.has(current)) {
        issues.push(`Folder ${folder.id} is inside its own subfolder`);
        break;
      }
      seen.add(current);
      current = parentOf.get(current) ?? null;
    }
  }
  return issues;
}

export const layoutSchema = layoutShape.superRefine((layout, ctx) => {
  for (const message of validateLayout(layout)) ctx.addIssue({ code: "custom", message });
});

export const layoutSettings = defineSettings({
  id: "layout",
  scope: "host",
  version: 1,
  schema: layoutSchema,
});

export const layoutRpc = settingsRpc(layoutSettings.id);

export const VIEW_MODES = [
  "folders",
  "focus",
  "open",
  "inbox",
  "ship",
  "runs",
  "catchup",
  "cleanup",
] as const;
export const QUEUE_MODES = ["inbox", "ship", "runs", "catchup", "cleanup"] as const;
export const GROUP_BYS = ["folder", "project", "status", "recency"] as const;
export const SHOWN_ABOVE = ["keep", "dim", "hide"] as const;
export const FOLDER_STATUSES = ["dot", "counts"] as const;
export const DENSITIES = ["comfortable", "compact"] as const;
export const BACKGROUNDS = ["hide", "show"] as const;

export type ViewMode = (typeof VIEW_MODES)[number];
export type QueueMode = (typeof QUEUE_MODES)[number];

/** The modes this build renders; a saved mode outside them opens Folders. */
export const BUILT_MODES: readonly ViewMode[] = VIEW_MODES;

export function isQueueMode(mode: ViewMode): mode is QueueMode {
  return (QUEUE_MODES as readonly string[]).includes(mode);
}
export type GroupBy = (typeof GROUP_BYS)[number];
export type ShownAbove = (typeof SHOWN_ABOVE)[number];
export type FolderStatus = (typeof FOLDER_STATUSES)[number];
export type Density = (typeof DENSITIES)[number];
export type Background = (typeof BACKGROUNDS)[number];

/** An optional choice; a value this version doesn't know is dropped, not a parse error. */
function choice<const T extends readonly [string, ...string[]]>(values: T) {
  return z.enum(values).optional().catch(undefined);
}

/**
 * Every field is optional, so documents saved before a field existed still parse.
 * `expanded`: row keys folder:<id>, project:<refKey>, workspace:<refKey>; unset until the first
 * save. `collapsed`: section and group header keys; unset until the first header toggle.
 * `opened`: default-collapsed headers the user opened.
 */
const viewShape = z.object({
  expanded: z.array(z.string()).optional(),
  mode: choice(VIEW_MODES),
  groupBy: choice(GROUP_BYS),
  shownAbove: choice(SHOWN_ABOVE),
  folderStatus: choice(FOLDER_STATUSES),
  density: choice(DENSITIES),
  background: choice(BACKGROUNDS),
  collapsed: z.array(z.string()).optional().catch(undefined),
  opened: z.array(z.string()).optional().catch(undefined),
});

/** `.catch(undefined)` leaves the key with an undefined value, which `z.json()` rejects. */
export function withoutUndefined<T>(value: T): T {
  if (Array.isArray(value)) return value.map(withoutUndefined) as T;
  if (typeof value !== "object" || value === null) return value;
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry !== undefined) out[key] = withoutUndefined(entry);
  }
  return out as T;
}

export const viewSchema = viewShape.transform(withoutUndefined);

export type ViewState = z.output<typeof viewSchema>;

export interface ViewPrefs {
  mode: ViewMode;
  groupBy: GroupBy;
  shownAbove: ShownAbove;
  folderStatus: FolderStatus;
  density: Density;
  /** Workspaces of background agents, which Paseo's sidebar hides until Show background. */
  background: Background;
}

export function viewPrefs(state: ViewState): ViewPrefs {
  return {
    mode: state.mode && BUILT_MODES.includes(state.mode) ? state.mode : "folders",
    groupBy: state.groupBy ?? "folder",
    shownAbove: state.shownAbove ?? "keep",
    folderStatus: state.folderStatus ?? "dot",
    density: state.density ?? "comfortable",
    background: state.background ?? "hide",
  };
}

/** The document to save: the latest stored values with this session's changed fields on top. */
export function mergeViewPatch(stored: ViewState, patch: ViewState): ViewState {
  return { ...stored, ...patch };
}

export const viewSettings = defineSettings({
  id: "view",
  scope: "device",
  version: 1,
  schema: viewSchema,
});
