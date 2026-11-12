import { type Indicator, worstIndicator } from "./status";
import type { ShownAbove } from "./layout";
import {
  type FolderNode,
  type ProjectNode,
  type WorkspaceDetail,
  type WorkspaceInfo,
  type WorkspaceNode,
  rowKey,
} from "./tree";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// ------------------------------------------------------------------ time

export interface ActivityTimes {
  statusEnteredAt: number | null;
  lastPromptAt: number | null;
  createdAt: number | null;
}

/**
 * The later of the last prompt and the last status change. A workspace with neither falls back
 * to its creation time. `statusEnteredAt` also moves when a workspace is read.
 */
export function lastActivity(times: ActivityTimes): number | null {
  const { statusEnteredAt: status, lastPromptAt: prompt } = times;
  if (status === null && prompt === null) return times.createdAt;
  return Math.max(status ?? -Infinity, prompt ?? -Infinity);
}

/** Local midnight of the day `offset` calendar days from `now`'s day. DST-safe. */
export function localDayStart(now: number, offset = 0): number {
  const date = new Date(now);
  date.setHours(0, 0, 0, 0);
  if (offset !== 0) {
    date.setDate(date.getDate() + offset);
    date.setHours(0, 0, 0, 0);
  }
  return date.getTime();
}

/** Running, or active at or after local midnight. */
export function isToday(
  workspace: ActivityTimes & { indicator: Indicator },
  midnight: number,
): boolean {
  if (workspace.indicator === "running") return true;
  const at = lastActivity(workspace);
  return at !== null && at >= midnight;
}

/** "now", "5m", "3h", "2d", then the local date ("Nov 3"). */
export function relativeTime(at: number, now: number): string {
  const elapsed = now - at;
  if (elapsed < MINUTE) return "now";
  if (elapsed < HOUR) return `${Math.floor(elapsed / MINUTE)}m`;
  if (elapsed < DAY) return `${Math.floor(elapsed / HOUR)}h`;
  if (elapsed < 7 * DAY) return `${Math.floor(elapsed / DAY)}d`;
  const date = new Date(at);
  return `${MONTHS[date.getMonth()]} ${date.getDate()}`;
}

/** Delay until the next whole minute, so a ticking clock flips labels on time. */
export function msToNextMinute(now: number): number {
  return MINUTE - (now % MINUTE);
}

// ------------------------------------------------------------------ shared

export const PATH_SEPARATOR = " › ";

/** Section and group headers in Focus and All open. */
export interface SectionNode {
  kind: "section";
  key: string;
  label: string;
  /** Lucide icon name; unused when `projectKey` draws an avatar. */
  icon: string;
  /** Tints the icon with this status color. */
  tone: Indicator | null;
  /** All open, grouped by project: avatar and New workspace. */
  projectKey: string | null;
  children: WorkspaceNode[];
  /** Rows inside, nested workers included. */
  count: number;
}

/** The text after the last "/" of a project's display name, or the whole name. */
export function shortName(displayName: string): string {
  const tail = displayName.slice(displayName.lastIndexOf("/") + 1);
  return tail === "" ? displayName : tail;
}

export interface TreeIndex {
  /** Folders in tree order (pinned first, A–Z, depth first) with their names from the top. */
  folders: { id: string; path: string[] }[];
  /** Project ref key → its folder id, or null at the top level. */
  folderOf: Map<string, string | null>;
  projectName: Map<string, string>;
  /** Project ref key → "Fivetro › WarehouseNow › docksnap"; just the short name when unplaced. */
  context: Map<string, string>;
}

export function indexTree(tree: readonly (FolderNode | ProjectNode)[]): TreeIndex {
  const index: TreeIndex = {
    folders: [],
    folderOf: new Map(),
    projectName: new Map(),
    context: new Map(),
  };
  const visit = (nodes: readonly (FolderNode | ProjectNode)[], path: string[]) => {
    for (const node of nodes) {
      if (node.kind === "folder") {
        const inner = [...path, node.name];
        index.folders.push({ id: node.id, path: inner });
        visit(node.children, inner);
      } else {
        index.folderOf.set(node.projectKey, node.folderId);
        index.projectName.set(node.projectKey, node.name);
        index.context.set(node.projectKey, [...path, shortName(node.name)].join(PATH_SEPARATOR));
      }
    }
  };
  visit(tree, []);
  return index;
}

/** What Focus and All open derive their rows from. */
export interface ViewInput {
  workspaces: readonly WorkspaceInfo[];
  /** Worker workspace key → coordinator workspace key (`coordinatorMap`). */
  coordinators: ReadonlyMap<string, string>;
  index: TreeIndex;
  /** Local midnight today (`localDayStart`). */
  midnight: number;
}

function compareText(left: string, right: string): number {
  return left.localeCompare(right, undefined, { sensitivity: "base", numeric: true });
}

function titleOf(workspace: WorkspaceInfo): string {
  return workspace.title ?? workspace.name;
}

/** Title A–Z, then key: the last tie-break everywhere, so order never depends on input order. */
function byTitle(left: WorkspaceInfo, right: WorkspaceInfo): number {
  return compareText(titleOf(left), titleOf(right)) || left.key.localeCompare(right.key);
}

/** Newest first; a missing time sorts last. */
function newestFirst(left: number | null, right: number | null): number {
  return (right ?? -Infinity) - (left ?? -Infinity);
}

function subtreeStatus(node: WorkspaceNode): Indicator | null {
  return worstIndicator(node.indicator, node.workersStatus);
}

export function countRows(nodes: readonly WorkspaceNode[]): number {
  return nodes.reduce((total, node) => total + 1 + countRows(node.workers), 0);
}

function workspaceRow(
  workspace: WorkspaceInfo,
  key: string,
  options: {
    detail: WorkspaceDetail;
    workers?: WorkspaceNode[];
    projectName?: string | null;
  },
): WorkspaceNode {
  const workers = options.workers ?? [];
  return {
    kind: "workspace",
    key,
    workspaceKey: workspace.key,
    projectKey: workspace.projectKey,
    title: titleOf(workspace),
    branch: workspace.branch,
    pinned: workspace.pinnedAt !== null,
    indicator: workspace.indicator,
    indicatorLabel: workspace.indicatorLabel,
    projectName: options.projectName ?? null,
    workers,
    workersStatus: workers.reduce<Indicator | null>(
      (status, worker) => worstIndicator(status, subtreeStatus(worker)),
      null,
    ),
    detail: options.detail,
  };
}

function sectionNode(
  key: string,
  label: string,
  icon: string,
  children: WorkspaceNode[],
  options: { tone?: Indicator | null; projectKey?: string | null } = {},
): SectionNode {
  return {
    kind: "section",
    key,
    label,
    icon,
    tone: options.tone ?? null,
    projectKey: options.projectKey ?? null,
    children,
    count: countRows(children),
  };
}

function activeWorkspaces(input: ViewInput): WorkspaceInfo[] {
  return input.workspaces.filter((workspace) => !workspace.archiving);
}

/** The coordinator's title for a workspace listed flat, or null. */
function coordinatorTitle(
  input: ViewInput,
  byKey: ReadonlyMap<string, WorkspaceInfo>,
  workspace: WorkspaceInfo,
): string | null {
  const coordinator = input.coordinators.get(workspace.key);
  const found = coordinator === undefined ? undefined : byKey.get(coordinator);
  return found ? titleOf(found) : null;
}

/** Context line, short project name for Compact, worker mark and time for a flat row. */
function flatDetail(
  input: ViewInput,
  byKey: ReadonlyMap<string, WorkspaceInfo>,
  workspace: WorkspaceInfo,
  since: "status" | "activity",
  hidePin = false,
): WorkspaceDetail {
  const name = input.index.projectName.get(workspace.projectKey);
  return {
    context: input.index.context.get(workspace.projectKey) ?? null,
    inline: name === undefined ? null : shortName(name),
    since: since === "status" ? workspace.statusEnteredAt : lastActivity(workspace),
    sinceKind: since,
    workerOf: coordinatorTitle(input, byKey, workspace),
    hidePin,
  };
}

// ------------------------------------------------------------------ Focus

export type FocusSectionId = "pinned" | "needs" | "review" | "today";

const FOCUS_SECTIONS: readonly {
  id: FocusSectionId;
  label: string;
  icon: string;
  tone: Indicator | null;
  since: "status" | "activity";
}[] = [
  { id: "pinned", label: "Pinned", icon: "Pin", tone: null, since: "activity" },
  { id: "needs", label: "Needs you", icon: "CircleAlert", tone: "needs_input", since: "status" },
  { id: "review", label: "Ready to review", icon: "CircleCheck", tone: "attention", since: "status" },
  { id: "today", label: "Today", icon: "Clock", tone: null, since: "activity" },
];

const SECTION_RANK: Record<FocusSectionId, number> = { pinned: 0, needs: 1, review: 2, today: 3 };

export function focusSectionKey(id: FocusSectionId): string {
  return `section:focus:${id}`;
}

/** The first section whose rule matches, top to bottom, or null (folders only). */
export function naturalSection(workspace: WorkspaceInfo, midnight: number): FocusSectionId | null {
  if (workspace.pinnedAt !== null) return "pinned";
  if (workspace.indicator === "needs_input" || workspace.indicator === "failed") return "needs";
  if (workspace.indicator === "attention") return "review";
  if (isToday(workspace, midnight)) return "today";
  return null;
}

/**
 * The workspace the user opened, as it was then. Until another workspace opens it keeps that
 * section and sorts by these values, so a read or a new status doesn't move it under the cursor.
 * Pinned isn't held: only the user's own pin or unpin moves a row in or out of it.
 */
export interface Hold {
  workspaceKey: string;
  section: FocusSectionId;
  indicator: Indicator;
  statusEnteredAt: number | null;
  activity: number | null;
}

export function captureHold(workspace: WorkspaceInfo, midnight: number): Hold | null {
  const section = naturalSection(workspace, midnight);
  if (section === null || section === "pinned") return null;
  return {
    workspaceKey: workspace.key,
    section,
    indicator: workspace.indicator,
    statusEnteredAt: workspace.statusEnteredAt,
    activity: lastActivity(workspace),
  };
}

/** The workspace's own section, or the held one while that ranks higher. */
export function focusSection(
  workspace: WorkspaceInfo,
  midnight: number,
  hold: Hold | null,
): FocusSectionId | null {
  const natural = naturalSection(workspace, midnight);
  if (hold === null || hold.workspaceKey !== workspace.key) return natural;
  if (natural === null || SECTION_RANK[natural] > SECTION_RANK[hold.section]) return hold.section;
  return natural;
}

interface SortValues {
  indicator: Indicator;
  statusEnteredAt: number | null;
  activity: number | null;
  pinnedAt: number | null;
}

function sortValues(workspace: WorkspaceInfo, hold: Hold | null): SortValues {
  const pinnedAt = workspace.pinnedAt === null ? null : Date.parse(workspace.pinnedAt);
  const held = hold !== null && hold.workspaceKey === workspace.key;
  return {
    indicator: held ? hold.indicator : workspace.indicator,
    statusEnteredAt: held ? hold.statusEnteredAt : workspace.statusEnteredAt,
    activity: held ? hold.activity : lastActivity(workspace),
    pinnedAt: Number.isNaN(pinnedAt) ? null : pinnedAt,
  };
}

const SECTION_ORDER: Record<FocusSectionId, (left: SortValues, right: SortValues) => number> = {
  pinned: (left, right) => newestFirst(right.pinnedAt, left.pinnedAt),
  needs: (left, right) =>
    Number(left.indicator !== "needs_input") - Number(right.indicator !== "needs_input") ||
    newestFirst(left.statusEnteredAt, right.statusEnteredAt),
  review: (left, right) => newestFirst(left.statusEnteredAt, right.statusEnteredAt),
  // Running rows keep their start order so they don't reshuffle; the rest go newest first.
  today: (left, right) => {
    const running = Number(right.indicator === "running") - Number(left.indicator === "running");
    if (running !== 0) return running;
    return left.indicator === "running"
      ? newestFirst(right.statusEnteredAt, left.statusEnteredAt)
      : newestFirst(left.activity, right.activity);
  },
};

export interface FocusResult {
  sections: SectionNode[];
  /** Workspace ref keys listed in a section. */
  shown: ReadonlySet<string>;
}

/** Status sections above the folder tree. Each workspace lands in at most one, flat. */
export function focusSections(input: ViewInput, hold: Hold | null): FocusResult {
  const workspaces = activeWorkspaces(input);
  const byKey = new Map(workspaces.map((workspace) => [workspace.key, workspace]));
  const buckets = new Map<FocusSectionId, WorkspaceInfo[]>();
  const shown = new Set<string>();
  for (const workspace of workspaces) {
    const id = focusSection(workspace, input.midnight, hold);
    if (id === null) continue;
    const list = buckets.get(id) ?? [];
    list.push(workspace);
    buckets.set(id, list);
    shown.add(workspace.key);
  }
  const sections: SectionNode[] = [];
  for (const definition of FOCUS_SECTIONS) {
    const list = buckets.get(definition.id);
    if (!list) continue;
    const order = SECTION_ORDER[definition.id];
    const key = focusSectionKey(definition.id);
    const rows = list
      .map((workspace) => ({ workspace, values: sortValues(workspace, hold) }))
      .sort((left, right) => order(left.values, right.values) || byTitle(left.workspace, right.workspace))
      .map(({ workspace }) =>
        workspaceRow(workspace, `${key}/${workspace.key}`, {
          detail: flatDetail(input, byKey, workspace, definition.since, definition.id === "pinned"),
        }),
      );
    sections.push(
      sectionNode(key, definition.label, definition.icon, rows, { tone: definition.tone }),
    );
  }
  return { sections, shown };
}

/**
 * The folder tree below the Focus sections. Keep leaves it alone; Dim marks rows listed above;
 * Hide removes them, except a coordinator that still has a listed worker (dimmed). A project
 * records how many of its workspaces moved up, for its "N workspaces shown above" row.
 */
export function applyShownAbove(
  tree: (FolderNode | ProjectNode)[],
  shown: ReadonlySet<string>,
  mode: ShownAbove,
): (FolderNode | ProjectNode)[] {
  if (mode === "keep" || shown.size === 0) return tree;
  let removed = 0;
  const visitWorkspace = (node: WorkspaceNode): WorkspaceNode | null => {
    const workers = node.workers.flatMap((worker) => visitWorkspace(worker) ?? []);
    const listed = shown.has(node.workspaceKey);
    if (listed && mode === "hide" && workers.length === 0) {
      removed += 1;
      return null;
    }
    return listed ? { ...node, workers, dim: true } : { ...node, workers };
  };
  const visit = (node: FolderNode | ProjectNode): FolderNode | ProjectNode => {
    if (node.kind === "folder") return { ...node, children: node.children.map(visit) };
    removed = 0;
    const workspaces = node.workspaces.flatMap((item) => visitWorkspace(item) ?? []);
    return removed > 0 ? { ...node, workspaces, shownAbove: removed } : { ...node, workspaces };
  };
  return tree.map(visit);
}

// ------------------------------------------------------------------ Show in folders

/** The rows to expand, top down, so a workspace's tree row is visible; null if it isn't there. */
export function revealPath(
  tree: readonly (FolderNode | ProjectNode)[],
  workspaceKey: string,
): { target: string; expand: string[] } | null {
  const target = rowKey("workspace", workspaceKey);
  const inWorkspaces = (nodes: readonly WorkspaceNode[], path: string[]): string[] | null => {
    for (const node of nodes) {
      if (node.key === target) return path;
      const hit = inWorkspaces(node.workers, [...path, node.key]);
      if (hit) return hit;
    }
    return null;
  };
  const visit = (nodes: readonly (FolderNode | ProjectNode)[], path: string[]): string[] | null => {
    for (const node of nodes) {
      const hit =
        node.kind === "folder"
          ? visit(node.children, [...path, node.key])
          : inWorkspaces(node.workspaces, [...path, node.key]);
      if (hit) return hit;
    }
    return null;
  };
  const expand = visit(tree, []);
  return expand === null ? null : { target, expand };
}
