import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";
import { type GitInfo, archiveRisk } from "./git";
import { withoutUndefined } from "./layout";
import { parsePlacementKey } from "./placement";
import type { CiState, FeedHealth, PrInfo, PrState, ReviewDecision } from "./pr";
import {
  type LinePart,
  type QueueAction,
  type QueueHold,
  type QueueRow,
  SEPARATOR,
  holdsByWorkspace,
  lineText,
  text,
} from "./queues";
import type { Indicator } from "./status";
import type { WorkspaceInfo, WorkspaceNode } from "./tree";
import {
  type SectionNode,
  type ViewInput,
  activeWorkspaces,
  compareText,
  flatDetail,
  lastActivity,
  localDayStart,
  nodeReuser,
  sectionNode,
  titleOf,
  workspaceRow,
} from "./views";

// Catch up: what changed since the user last moved the baseline. The baseline lives in its own
// device document, written only by Mark all seen, a row's Seen and the first run.

export const BASELINE_MAX = 500;
/** Started allows for this much clock skew between host and device. */
const SKEW_MS = 5 * 60_000;
const TITLE_MAX = 80;
const CONTEXT_MAX = 120;

const INDICATORS = ["needs_input", "failed", "running", "attention", "done"] as const;

/** A PR field this version can't read is unknown (absent), never a parse error. */
function known<const T extends readonly [string, ...string[]]>(values: T) {
  return z.enum(values).nullable().optional().catch(undefined);
}

const entrySchema = z.object({
  t: z.string(),
  c: z.string(),
  i: z.enum(INDICATORS),
  pr: known(["open", "draft", "merged", "closed"]),
  ci: known(["passed", "failed", "running"]),
  rv: known(["approved", "changes_requested", "pending"]),
});

/** One workspace as it was at the baseline. An absent PR field is unknown and never compared. */
export type BaselineEntry = z.output<typeof entrySchema>;

const baselineSchema = z.object({
  at: z.string().refine((value) => !Number.isNaN(Date.parse(value))),
  // An entry that doesn't parse (an unknown status) is dropped; the others stay.
  workspaces: z.record(z.string(), z.unknown()).transform((raw) => {
    const entries: Record<string, BaselineEntry> = {};
    for (const [workspaceKey, value] of Object.entries(raw)) {
      const parsed = entrySchema.safeParse(value);
      if (parsed.success) entries[workspaceKey] = parsed.data;
    }
    return entries;
  }),
  seen: z.record(z.string(), z.string()).optional().catch(undefined),
});

export type Baseline = z.output<typeof baselineSchema>;

/** An invalid baseline is dropped; Catch up then runs its first run. */
const catchupSchema = z
  .object({ baseline: baselineSchema.optional().catch(undefined) })
  .transform(withoutUndefined);

export type CatchupState = z.output<typeof catchupSchema>;

export const catchupSettings = defineSettings({
  id: "catchup",
  scope: "device",
  version: 1,
  schema: catchupSchema,
});

// ------------------------------------------------------------------ diff

export type CatchUpSectionId = "needs" | "finished" | "pr" | "started" | "gone";

const SECTIONS: readonly {
  id: CatchUpSectionId;
  label: string;
  icon: string;
  tone: Indicator | null;
  tooltip?: string;
}[] = [
  { id: "needs", label: "Now needs you", icon: "CircleAlert", tone: "needs_input" },
  { id: "finished", label: "Finished", icon: "CircleCheck", tone: "attention" },
  { id: "pr", label: "PR and checks", icon: "GitPullRequest", tone: null },
  { id: "started", label: "Started", icon: "Sparkles", tone: "running" },
  {
    id: "gone",
    label: "Gone (archived)",
    icon: "Archive",
    tone: null,
    tooltip: "In the baseline, no longer open",
  },
];

export function catchUpSectionKey(id: CatchUpSectionId): string {
  return `section:catchup:${id}`;
}

export type ChangePart =
  | { kind: "status"; from: Indicator; to: Indicator }
  | { kind: "pr"; from: PrState | null; to: PrState; number: number }
  | { kind: "ci"; from: CiState | null; to: CiState }
  | { kind: "review"; from: ReviewDecision | null; to: ReviewDecision }
  /** `by`: the coordinator's display name for a worker. */
  | { kind: "started"; by: string | null };

export interface Change {
  workspace: WorkspaceInfo;
  section: Exclude<CatchUpSectionId, "gone">;
  parts: ChangePart[];
}

export interface Gone {
  key: string;
  entry: BaselineEntry;
}

export interface CatchUpInput extends ViewInput {
  /** PRs by workspace ref key; empty while the PR family is in error. */
  prs: ReadonlyMap<string, PrInfo>;
  /** Git state by workspace ref key, for the row menu's archive risk. */
  gits: ReadonlyMap<string, GitInfo>;
  health: FeedHealth;
  /** The host's workspace feed has fully loaded since its last subscribe. */
  loaded(hostId: string): boolean;
  /** The raw workspace feed of the workspace's host lists it. */
  feedLists(workspaceKey: string): boolean;
  /**
   * The workspace's descriptor can say whether it has a PR: not without `githubRuntime`, with
   * forge features off, or with a forge error.
   */
  prKnown(workspaceKey: string): boolean;
  /** The workspace feed's connection is up; Gone hides while it isn't. */
  connected: boolean;
}

interface PrNow {
  pr: PrState | null;
  ci: CiState | null;
  rv: ReviewDecision | null;
  number: number | null;
}

function hostOf(workspaceKey: string): string | null {
  return parsePlacementKey(workspaceKey)?.hostId ?? null;
}

function hostLoaded(input: CatchUpInput, workspaceKey: string): boolean {
  const hostId = hostOf(workspaceKey);
  return hostId !== null && input.loaded(hostId);
}

/**
 * The workspace's PR fields now, or null when they're unknown: the PR family is in error, its
 * host's feed hasn't fully loaded or doesn't list it yet (a missing PR would read as none), or its
 * descriptor can't say.
 */
function prNow(input: CatchUpInput, workspaceKey: string): PrNow | null {
  if (
    !input.health.pr ||
    !hostLoaded(input, workspaceKey) ||
    !input.feedLists(workspaceKey) ||
    !input.prKnown(workspaceKey)
  )
    return null;
  const pr = input.prs.get(workspaceKey) ?? null;
  return {
    pr: pr?.state ?? null,
    ci: pr?.ci?.state ?? null,
    rv: pr?.review ?? null,
    number: pr?.number ?? null,
  };
}

function statusSection(to: Indicator): Change["section"] | null {
  if (to === "needs_input" || to === "failed") return "needs";
  if (to === "attention" || to === "done") return "finished";
  return null;
}

/**
 * The parts that differ; PR fields only where both sides are known, and never to none. Ready to
 * review → Done isn't a change: the user opened it.
 */
function diffParts(entry: BaselineEntry, workspace: WorkspaceInfo, now: PrNow | null): ChangePart[] {
  const parts: ChangePart[] = [];
  if (entry.i !== workspace.indicator && !(entry.i === "attention" && workspace.indicator === "done"))
    parts.push({ kind: "status", from: entry.i, to: workspace.indicator });
  if (now === null) return parts;
  if (entry.pr !== undefined && now.pr !== null && now.number !== null && entry.pr !== now.pr)
    parts.push({ kind: "pr", from: entry.pr, to: now.pr, number: now.number });
  if (entry.ci !== undefined && now.ci !== null && entry.ci !== now.ci)
    parts.push({ kind: "ci", from: entry.ci, to: now.ci });
  if (entry.rv !== undefined && now.rv !== null && entry.rv !== now.rv)
    parts.push({ kind: "review", from: entry.rv, to: now.rv });
  return parts;
}

function sectionOf(parts: readonly ChangePart[]): Change["section"] | null {
  const status = parts.find((part) => part.kind === "status");
  // A status change to running alone isn't news.
  if (status && parts.length === 1 && status.to === "running") return null;
  if (parts.some((part) => part.kind === "started")) return "started";
  return (status && statusSection(status.to)) ?? (parts.length > 0 ? "pr" : null);
}

function coordinatorName(
  input: CatchUpInput,
  byKey: ReadonlyMap<string, WorkspaceInfo>,
  workspace: WorkspaceInfo,
): string | null {
  const coordinator = input.coordinators.get(workspace.key);
  const found = coordinator === undefined ? undefined : byKey.get(coordinator);
  return found ? titleOf(found) : null;
}

/** One workspace's change against the baseline, or null when it has none to list. */
function changeOf(
  baseline: Baseline,
  input: CatchUpInput,
  byKey: ReadonlyMap<string, WorkspaceInfo>,
  workspace: WorkspaceInfo,
): Change | null {
  const entry = baseline.workspaces[workspace.key];
  let parts: ChangePart[];
  if (entry === undefined) {
    const created = workspace.createdAt;
    if (created === null || created <= Date.parse(baseline.at) - SKEW_MS) return null;
    parts = [{ kind: "started", by: coordinatorName(input, byKey, workspace) }];
  } else parts = diffParts(entry, workspace, prNow(input, workspace.key));
  const section = sectionOf(parts);
  return section === null ? null : { workspace, section, parts };
}

/**
 * Now against the baseline, per workspace ref key: Started (created after the baseline, less the
 * skew margin),
 * Changed (status, or PR, CI and review where both sides are known), and Gone (in the baseline,
 * archived or no longer listed, on a host whose feed has fully loaded while connected).
 */
export function catchUp(baseline: Baseline, now: CatchUpInput): { changes: Change[]; gone: Gone[] } {
  const byKey = new Map(now.workspaces.map((workspace) => [workspace.key, workspace]));
  const changes = activeWorkspaces(now).flatMap((workspace) => changeOf(baseline, now, byKey, workspace) ?? []);
  const gone: Gone[] = [];
  if (now.connected)
    for (const [workspaceKey, entry] of Object.entries(baseline.workspaces)) {
      if (!hostLoaded(now, workspaceKey)) continue;
      const listed = byKey.get(workspaceKey);
      // The snapshot list can lag the feed: a workspace the feed still lists isn't gone.
      if (listed ? listed.archiving : !now.feedLists(workspaceKey)) gone.push({ key: workspaceKey, entry });
    }
  return { changes, gone };
}

// ------------------------------------------------------------------ text

const STATUS_LABELS: Record<Indicator, string> = {
  needs_input: "Needs input",
  failed: "Failed",
  running: "Working",
  attention: "Ready to review",
  done: "Done",
};

const CI_WORDS: Record<CiState, string> = {
  failed: "checks went red",
  passed: "checks went green",
  running: "checks running",
};

const REVIEW_WORDS: Record<ReviewDecision, string> = {
  approved: "approved",
  changes_requested: "changes requested",
  pending: "review pending",
};

function partText(part: ChangePart): string {
  switch (part.kind) {
    case "status":
      return `${STATUS_LABELS[part.from]} → ${STATUS_LABELS[part.to]}`;
    case "pr":
      return part.from === null ? `PR #${part.number} opened` : `PR #${part.number} ${part.to}`;
    case "ci":
      return CI_WORDS[part.to];
    case "review":
      return REVIEW_WORDS[part.to];
    case "started":
      return part.by === null ? "Started" : `Started by ${part.by}`;
  }
}

export function changeText(parts: readonly ChangePart[]): string {
  return parts.map(partText).join(" · ");
}

/**
 * The JSON of the change parts, what Seen records. Ready to review and Done read the same:
 * opening a workspace clears Ready to review, and that must not make the row unseen. A
 * coordinator's rename doesn't either.
 */
export function changeSignature(parts: readonly ChangePart[]): string {
  return JSON.stringify(
    parts.map((part) => {
      if (part.kind === "status") return { ...part, to: part.to === "attention" ? "done" : part.to };
      if (part.kind === "started") return { kind: part.kind };
      return part;
    }),
  );
}

// ------------------------------------------------------------------ sections

export interface CatchUpResult {
  sections: SectionNode[];
  /** Workspace ref key → its row's change signature, for Seen. */
  signatures: ReadonlyMap<string, string>;
  /** Row key → its change text, for search. */
  searchText: ReadonlyMap<string, string>;
  /** Rows listed, Gone included. */
  listed: number;
  /** Listed workspaces without a row. */
  unchanged: number;
  /** Listed workspaces whose agent is working. */
  working: number;
}

const EMPTY: CatchUpResult = {
  sections: [],
  signatures: new Map(),
  searchText: new Map(),
  listed: 0,
  unchanged: 0,
  working: 0,
};

const SEEN: QueueAction = {
  id: "seen",
  label: "Mark seen",
  icon: "Check",
  kind: "ghost",
  iconOnly: true,
};

function changeRow(
  input: CatchUpInput,
  byKey: ReadonlyMap<string, WorkspaceInfo>,
  workspace: WorkspaceInfo,
  parts: readonly ChangePart[],
  seen: boolean,
  rowKey: string,
): WorkspaceNode {
  const what = changeText(parts);
  const line2: LinePart[] = what === "" ? [] : [text(what)];
  const pr = input.health.pr ? (input.prs.get(workspace.key) ?? null) : null;
  const context = input.index.context.get(workspace.projectKey) ?? null;
  const line3Parts: LinePart[] = [];
  if (pr) line3Parts.push({ kind: "pr", pr, words: true });
  if (pr && context) line3Parts.push(SEPARATOR);
  if (context) line3Parts.push(text(context));
  const tooltip = [what, lineText(line3Parts)].filter((line) => line).join("\n");
  // The row menu's archive warns with this; unknown while the git family is in error.
  const risk = input.health.git ? archiveRisk(pr, input.gits.get(workspace.key) ?? null) : null;
  const queue: QueueRow = {
    line2,
    line3: null,
    line3Parts,
    action: seen ? null : SEEN,
    tooltip,
    ...(seen ? { seen: true as const } : {}),
    ...(risk ? { risk } : {}),
  };
  return workspaceRow(workspace, rowKey, {
    detail: flatDetail(input, byKey, workspace, "activity"),
    queue,
  });
}

function goneRow(item: Gone): WorkspaceNode {
  const { entry } = item;
  return {
    kind: "workspace",
    key: `${catchUpSectionKey("gone")}/${item.key}`,
    workspaceKey: item.key,
    projectKey: "",
    title: entry.t,
    branch: null,
    pinned: false,
    indicator: entry.i,
    indicatorLabel: null,
    projectName: null,
    workers: [],
    workersStatus: null,
    detail: {
      context: entry.c,
      inline: entry.c || null,
      since: null,
      sinceKind: "activity",
      workerOf: null,
      hidePin: true,
    },
    queue: {
      line2: entry.c ? [text(entry.c)] : [],
      line3: null,
      action: null,
      tooltip: entry.c,
      lead: { icon: "Archive", tone: "done" },
      gone: true,
    },
  };
}

/** Newest first; a missing time sorts last. */
function newestFirst(left: number | null, right: number | null): number {
  return (right ?? -Infinity) - (left ?? -Infinity);
}

/**
 * Catch up's sections, empty ones left out. A held workspace (the opened one) keeps its section
 * and sort time even after its change goes away. Nodes equal to ones in `previous` keep that
 * identity. Empty without a baseline.
 */
export function catchUpSections(
  baseline: Baseline | undefined,
  input: CatchUpInput,
  holds: readonly (QueueHold | null)[],
  previous: CatchUpResult | null = null,
): CatchUpResult {
  if (baseline === undefined) return EMPTY;
  const { changes, gone } = catchUp(baseline, input);
  const held = holdsByWorkspace(holds, "catchup");
  const active = activeWorkspaces(input);
  const byKey = new Map(input.workspaces.map((workspace) => [workspace.key, workspace]));
  const changeByKey = new Map(changes.map((change) => [change.workspace.key, change]));

  const buckets = new Map<CatchUpSectionId, { workspace: WorkspaceInfo; parts: ChangePart[]; activity: number | null }[]>();
  for (const workspace of active) {
    const hold = held.get(workspace.key);
    const change = changeByKey.get(workspace.key);
    if (!change && !hold) continue;
    const id = (hold?.section as CatchUpSectionId | undefined) ?? change?.section;
    if (id === undefined || id === "gone") continue;
    const list = buckets.get(id) ?? [];
    list.push({
      workspace,
      parts: change?.parts ?? [],
      activity: hold ? hold.activity : lastActivity(workspace),
    });
    buckets.set(id, list);
  }

  const reuse = nodeReuser(previous?.sections ?? []);
  const signatures = new Map<string, string>();
  const searchText = new Map<string, string>();
  const sections: SectionNode[] = [];
  let rows = 0;
  for (const definition of SECTIONS) {
    const key = catchUpSectionKey(definition.id);
    let children: WorkspaceNode[];
    if (definition.id === "gone") {
      children = gone
        .slice()
        .sort((left, right) => compareText(left.entry.t, right.entry.t) || left.key.localeCompare(right.key))
        .map((item) => reuse(goneRow(item)));
    } else {
      const list = buckets.get(definition.id) ?? [];
      list.sort(
        (left, right) =>
          newestFirst(left.activity, right.activity) ||
          compareText(titleOf(left.workspace), titleOf(right.workspace)) ||
          left.workspace.key.localeCompare(right.workspace.key),
      );
      children = list.map(({ workspace, parts }) => {
        const signature = changeSignature(parts);
        const rowKey = `${key}/${workspace.key}`;
        signatures.set(workspace.key, signature);
        searchText.set(rowKey, changeText(parts));
        // A held row whose change went away has nothing left to mark.
        const seen = parts.length === 0 || baseline.seen?.[workspace.key] === signature;
        return reuse(changeRow(input, byKey, workspace, parts, seen, rowKey));
      });
    }
    if (children.length === 0) continue;
    rows += children.length;
    sections.push(
      reuse(
        sectionNode(key, definition.label, definition.icon, children, {
          tone: definition.tone,
          tooltip: definition.tooltip ?? null,
        }),
      ),
    );
  }
  const changed = rows - gone.length;
  return {
    sections,
    signatures,
    searchText,
    listed: rows,
    unchanged: Math.max(0, active.length - changed),
    working: active.filter((workspace) => workspace.indicator === "running").length,
  };
}

/** The hold for an opened workspace: its Catch up section and sort time; null without a row. */
export function captureCatchUpHold(
  workspace: WorkspaceInfo,
  baseline: Baseline | undefined,
  input: CatchUpInput,
): QueueHold | null {
  if (baseline === undefined || workspace.archiving) return null;
  const byKey = new Map(input.workspaces.map((item) => [item.key, item]));
  const change = changeOf(baseline, input, byKey, workspace);
  if (change === null) return null;
  return { workspaceKey: workspace.key, mode: "catchup", section: change.section, activity: lastActivity(workspace) };
}

// ------------------------------------------------------------------ writes

function cut(value: string, max: number): string {
  const chars = Array.from(value);
  return chars.length <= max ? value : chars.slice(0, max).join("");
}

/**
 * At most `BASELINE_MAX` entries: copied entries of hosts that aren't loaded go first, then the
 * oldest last activity.
 */
function bound(
  entries: Record<string, BaselineEntry>,
  copied: ReadonlySet<string>,
  activity: ReadonlyMap<string, number | null>,
): Record<string, BaselineEntry> {
  const keys = Object.keys(entries);
  if (keys.length <= BASELINE_MAX) return entries;
  const keep = keys
    .sort(
      (left, right) =>
        Number(copied.has(left)) - Number(copied.has(right)) ||
        newestFirst(activity.get(left) ?? null, activity.get(right) ?? null) ||
        left.localeCompare(right),
    )
    .slice(0, BASELINE_MAX);
  return Object.fromEntries(keep.map((key) => [key, entries[key] as BaselineEntry]));
}

/** The PR field now when known, else the old one; a known old value never turns into none. */
function keep<T>(now: T | null | undefined, before: T | null | undefined): T | null | undefined {
  if (now === undefined || (now === null && before !== undefined && before !== null)) return before;
  return now;
}

/**
 * The baseline moved to `at`, losing nothing it knew: one entry per listed workspace with its
 * indicator now, its PR fields from the PR family when known, else copied from the old entry or
 * left unknown. Old entries the raw feed still lists are kept while the snapshot list lags, and
 * entries of configured hosts (`hosts`) that aren't loaded are copied; other hosts' entries go.
 * `seen` clears.
 */
export function markAllSeen(
  old: Baseline | undefined,
  input: CatchUpInput & { hosts: readonly string[] },
  at: number,
): Baseline {
  const entries: Record<string, BaselineEntry> = {};
  const activity = new Map<string, number | null>();
  for (const workspace of activeWorkspaces(input)) {
    const before = old?.workspaces[workspace.key];
    const now = prNow(input, workspace.key);
    const entry: BaselineEntry = {
      t: cut(titleOf(workspace), TITLE_MAX),
      c: cut(input.index.context.get(workspace.projectKey) ?? "", CONTEXT_MAX),
      i: workspace.indicator,
    };
    const pr = keep(now?.pr, before?.pr);
    const ci = keep(now?.ci, before?.ci);
    const rv = keep(now?.rv, before?.rv);
    if (pr !== undefined) entry.pr = pr;
    if (ci !== undefined) entry.ci = ci;
    if (rv !== undefined) entry.rv = rv;
    entries[workspace.key] = entry;
    activity.set(workspace.key, lastActivity(workspace));
  }
  const copied = new Set<string>();
  const configured = new Set(input.hosts);
  for (const [workspaceKey, entry] of Object.entries(old?.workspaces ?? {})) {
    if (workspaceKey in entries) continue;
    const hostId = hostOf(workspaceKey);
    const offline = hostId !== null && configured.has(hostId) && !input.loaded(hostId);
    if (!offline && !input.feedLists(workspaceKey)) continue;
    entries[workspaceKey] = entry;
    if (offline) copied.add(workspaceKey);
  }
  return { at: new Date(at).toISOString(), workspaces: bound(entries, copied, activity) };
}

/**
 * The baseline with one row marked seen at `signature`. `seen` keeps only keys in the baseline or
 * listed now (`listed`), so it doesn't grow.
 */
export function markSeen(
  baseline: Baseline,
  workspaceKey: string,
  signature: string,
  listed: ReadonlySet<string>,
): Baseline {
  const seen: Record<string, string> = {};
  for (const [key, value] of Object.entries(baseline.seen ?? {}))
    if (key in baseline.workspaces || listed.has(key)) seen[key] = value;
  seen[workspaceKey] = signature;
  return { ...baseline, seen };
}

/**
 * The first run writes a baseline once the document is ready without one (never on an invalid or
 * unreadable one), at least one host is online, none is still connecting, and every online host's
 * workspace feed has loaded.
 */
export function firstRunDue(state: {
  doc: { status: "loading" | "ready" | "invalid" | "error"; baseline: Baseline | undefined };
  hosts: readonly { serverId: string; status: string }[];
  loaded(hostId: string): boolean;
}): boolean {
  if (state.doc.status !== "ready" || state.doc.baseline !== undefined) return false;
  const online = state.hosts.filter((host) => host.status === "online");
  return (
    online.length > 0 &&
    !state.hosts.some((host) => host.status === "connecting") &&
    online.every((host) => state.loaded(host.serverId))
  );
}

// ------------------------------------------------------------------ strip, empty, footer

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/** Local `HH:MM` today, `Yesterday HH:MM`, else `<Mon D> HH:MM`. */
export function clockLabel(at: number, now: number): string {
  const date = new Date(at);
  const clock = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (at >= localDayStart(now)) return clock;
  if (at >= localDayStart(now, -1)) return `Yesterday ${clock}`;
  return `${MONTHS[date.getMonth()]} ${date.getDate()} ${clock}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * `Since <time> · <N> unseen` with Mark all seen while anything is listed (`listed`, before
 * search), else `Baseline <time>`. N counts the rows the search leaves; Gone rows are unseen.
 */
export function catchUpStrip(
  sections: readonly SectionNode[],
  listed: number,
  at: number,
  now: number,
): { text: string; button: boolean } {
  const time = clockLabel(at, now);
  if (listed === 0) return { text: `Baseline ${time}`, button: false };
  const unseen = sections.reduce(
    (total, section) => total + section.children.filter((node) => !node.queue?.seen).length,
    0,
  );
  return { text: `Since ${time} · ${unseen} unseen`, button: true };
}

export function catchUpEmpty(state: {
  searching: boolean;
  /** The first run wrote the baseline in this session. */
  tracking: boolean;
  at: number;
  now: number;
  working: number;
}): { title: string; body: string | null } {
  if (state.searching) return { title: "No matches", body: null };
  if (state.tracking)
    return { title: "Tracking starts now", body: "Changes from here on show up in this list." };
  return {
    title: "Nothing changed",
    body: `Since ${clockLabel(state.at, state.now)}. ${plural(state.working, "agent")} working.`,
  };
}

export function catchUpFooter(unchanged: number): string {
  return `${plural(unchanged, "workspace")} unchanged. Net change only: a failure that recovered in between is not shown.`;
}
