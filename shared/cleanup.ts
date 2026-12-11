import type { AgentDetail, QueueFields } from "./entities";
import {
  type ArchiveRisk,
  type GitInfo,
  type ScriptInfo,
  archiveRisk,
  archiveStillOk,
  feedReady,
} from "./git";
import type { FeedHealth, PrInfo } from "./pr";
import { agentsByWorkspace } from "./prompts";
import { parsePlacementKey } from "./placement";
import { shipArchiveOk } from "./ship";
import {
  type KillTarget,
  type LinePart,
  type QueueAction,
  type QueueHold,
  type QueueRow,
  SEPARATOR,
  holdsByWorkspace,
  lineText,
  sizeGate,
  text,
} from "./queues";
import { type Indicator, isWorking } from "./status";
import type { WorkspaceInfo, WorkspaceKind } from "./tree";
import {
  type SectionNode,
  type ViewInput,
  activeWorkspaces,
  compareText,
  flatDetail,
  nodeReuser,
  relativeTime,
  sectionNode,
  shortName,
  titleOf,
  workspaceRow,
} from "./views";

// Cleanup: which workspaces can go, and which still hold work archiving would lose.

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const IDLE_DAYS = 7;

export type CleanupSectionId = "safe" | "deleted" | "closed" | "idle" | "holds" | "running";

const SECTIONS: readonly {
  id: CleanupSectionId;
  label: string;
  icon: string;
  tone: Indicator | null;
  tooltip: string | null;
}[] = [
  {
    id: "safe",
    label: "Safe to archive",
    icon: "GitMerge",
    tone: "attention",
    tooltip: "PR merged, tree clean, nothing unpushed",
  },
  {
    id: "deleted",
    label: "Merged, branch deleted",
    icon: "GitMerge",
    tone: null,
    tooltip: "PR merged, remote branch deleted. Archive one at a time",
  },
  { id: "closed", label: "PR closed", icon: "GitPullRequestClosed", tone: "failed", tooltip: null },
  { id: "idle", label: "Idle 7+ days", icon: "Clock", tone: null, tooltip: null },
  {
    id: "holds",
    label: "Holds work",
    icon: "TriangleAlert",
    tone: "needs_input",
    tooltip: "Would lose uncommitted or unpushed work. Never in a bulk action",
  },
  {
    id: "running",
    label: "Still running",
    icon: "Terminal",
    tone: "running",
    tooltip: "Agent done, terminals or scripts alive",
  },
];

/** The sections that can go: the strip's N. */
const CAN_GO: readonly CleanupSectionId[] = ["safe", "deleted", "closed", "idle"];

export function cleanupSectionKey(id: CleanupSectionId): string {
  return `section:cleanup:${id}`;
}

/** A live terminal of a workspace, from `useTerminals`. */
export interface TerminalInfo {
  /** Terminal ref key. */
  key: string;
  /** Terminal id, as a script's `terminalId` names it. */
  id: string;
}

// ------------------------------------------------------------------ rules

/**
 * Cleanup lists only finished worktrees nobody is working in: not pinned, not archiving, no
 * agent working or waiting, and no worker below it that isn't done. An unknown kind is no
 * worktree.
 */
export function cleanupEligible(
  workspace: Pick<WorkspaceInfo, "pinnedAt" | "archiving" | "indicator">,
  kind: WorkspaceKind | null,
  liveWorkers: boolean,
): boolean {
  return (
    kind === "worktree" &&
    workspace.pinnedAt === null &&
    !workspace.archiving &&
    !isWorking(workspace.indicator) &&
    workspace.indicator !== "needs_input" &&
    !liveWorkers
  );
}

/**
 * The latest of the workspace's visible agents' activity, its last prompt and its last status
 * change; else its creation time. `statusEnteredAt` also moves when a workspace is read.
 */
export function idleSince(
  workspace: Pick<WorkspaceInfo, "statusEnteredAt" | "lastPromptAt" | "createdAt">,
  agents: readonly AgentDetail[],
): number | null {
  let latest: number | null = null;
  const consider = (at: number | null) => {
    if (at !== null && (latest === null || at > latest)) latest = at;
  };
  for (const agent of agents) if (!agent.background) consider(agent.lastActivityAt);
  consider(workspace.lastPromptAt);
  consider(workspace.statusEnteredAt);
  return latest ?? workspace.createdAt;
}

/** "idle 5m", "idle 3h", "idle 2d"; past a week still in days. */
export function idleText(at: number, now: number): string {
  const elapsed = now - at;
  if (elapsed >= IDLE_DAYS * DAY) return `idle ${Math.floor(elapsed / DAY)}d`;
  const relative = relativeTime(at, now);
  return relative === "now" ? "idle <1m" : `idle ${relative}`;
}

/** Running scripts, known only while the git family is healthy. */
function runningScripts(git: GitInfo | null, health: FeedHealth): ScriptInfo[] {
  return health.git && git ? git.scripts.filter((script) => script.running) : [];
}

export interface CleanupFacts {
  indicator: Indicator;
  pr: PrInfo | null;
  git: GitInfo | null;
  health: FeedHealth;
  idleAt: number | null;
  now: number;
  /** Live terminals; empty for a host whose terminals can't be listed. */
  terminals: readonly TerminalInfo[];
}

/**
 * The section an eligible workspace belongs to, first match; null when Cleanup doesn't list it.
 * Without PR and git data nothing is known to be safe, so only Still running remains.
 */
export function cleanupBucket(facts: CleanupFacts): CleanupSectionId | null {
  const { pr, git, health } = facts;
  if (health.pr && health.git) {
    const merged = pr?.state === "merged";
    const candidate =
      merged ||
      pr?.state === "closed" ||
      (pr === null && facts.idleAt !== null && facts.now - facts.idleAt >= IDLE_DAYS * DAY);
    if (candidate) {
      const risk = archiveRisk(pr, git);
      if (risk.branchDeleted) return "deleted";
      if (risk.reasons.length > 0) return "holds";
      return merged ? "safe" : pr === null ? "idle" : "closed";
    }
  }
  const alive = facts.terminals.length > 0 || runningScripts(git, health).length > 0;
  return facts.indicator === "done" && alive ? "running" : null;
}

/** Every terminal, then running scripts' terminals the list doesn't show, each once. */
export function killTargets(
  terminals: readonly TerminalInfo[],
  scripts: readonly ScriptInfo[],
): KillTarget[] {
  const targets: KillTarget[] = terminals.map((terminal) => ({
    terminalKey: terminal.key,
    terminalId: terminal.id,
  }));
  const seen = new Set(targets.map((target) => target.terminalId));
  for (const script of scripts) {
    if (!script.running || script.terminalId === null || seen.has(script.terminalId)) continue;
    seen.add(script.terminalId);
    targets.push({ terminalKey: null, terminalId: script.terminalId });
  }
  return targets;
}

// ------------------------------------------------------------------ sections

export interface CleanupInput extends ViewInput {
  /** PRs by workspace ref key; empty while the PR family is in error. */
  prs: ReadonlyMap<string, PrInfo>;
  /** Git state by workspace ref key; empty while the git family is in error. */
  gits: ReadonlyMap<string, GitInfo>;
  health: FeedHealth;
  /** Agent snapshots, for idle time. */
  agents: readonly AgentDetail[];
  /** Kind and diff size by workspace ref key. */
  fields: ReadonlyMap<string, QueueFields>;
  /** Live terminals by workspace ref key; none for hosts whose terminals can't be listed. */
  terminals: ReadonlyMap<string, readonly TerminalInfo[]>;
  /** Hosts whose terminals were listed; on any other the counts leave terminals out. */
  terminalsKnown: ReadonlySet<string>;
  now: number;
  /** The host's feed has fully loaded since its last subscribe; what a confirm requires. */
  loaded(hostId: string): boolean;
}

const NO_TERMINALS: readonly TerminalInfo[] = [];

/** One `cleanupSections` pass: what every row reads, indexed once. */
interface Context {
  input: CleanupInput;
  agentsOf: ReadonlyMap<string, readonly AgentDetail[]>;
  /** Workspaces with a worker below them, at any depth, whose indicator isn't done. */
  liveCoordinators: ReadonlySet<string>;
}

/** Workspaces with a worker below them, at any depth, whose indicator isn't done. */
export function liveCoordinators(
  workspaces: readonly WorkspaceInfo[],
  coordinators: ReadonlyMap<string, string>,
): Set<string> {
  const live = new Set<string>();
  for (const worker of workspaces) {
    if (worker.indicator === "done") continue;
    const seen = new Set<string>([worker.key]);
    let above = coordinators.get(worker.key);
    while (above !== undefined && !seen.has(above)) {
      seen.add(above);
      live.add(above);
      above = coordinators.get(above);
    }
  }
  return live;
}

function contextOf(input: CleanupInput): Context {
  return {
    input,
    agentsOf: agentsByWorkspace(input.agents),
    liveCoordinators: liveCoordinators(activeWorkspaces(input), input.coordinators),
  };
}

function idleOf(context: Context, workspace: WorkspaceInfo): number | null {
  return idleSince(workspace, context.agentsOf.get(workspace.key) ?? []);
}

function factsOf(context: Context, workspace: WorkspaceInfo): CleanupFacts {
  const { input } = context;
  return {
    indicator: workspace.indicator,
    pr: input.health.pr ? (input.prs.get(workspace.key) ?? null) : null,
    git: input.health.git ? (input.gits.get(workspace.key) ?? null) : null,
    health: input.health,
    idleAt: idleOf(context, workspace),
    now: input.now,
    terminals: input.terminals.get(workspace.key) ?? NO_TERMINALS,
  };
}

function bucketOf(context: Context, workspace: WorkspaceInfo): CleanupSectionId | null {
  const kind = context.input.fields.get(workspace.key)?.kind ?? null;
  if (!cleanupEligible(workspace, kind, context.liveCoordinators.has(workspace.key))) return null;
  return cleanupBucket(factsOf(context, workspace));
}

/**
 * The workspace's section on current data, holds ignored: what a confirm re-checks. Null until
 * its host has fully loaded, and while either family is in error.
 */
export function currentCleanupSection(
  workspaceKey: string,
  input: CleanupInput,
): CleanupSectionId | null {
  if (!feedReady(workspaceKey, input)) return null;
  const workspace = activeWorkspaces(input).find((item) => item.key === workspaceKey);
  return workspace ? bucketOf(contextOf(input), workspace) : null;
}

/**
 * A Cleanup row's Archive at confirm: the row is still in the section it was pressed in, on a
 * loaded, healthy feed, and risks no more than the dialog showed.
 */
export function cleanupArchiveOk(
  workspaceKey: string,
  section: CleanupSectionId | null,
  shown: ArchiveRisk,
  input: CleanupInput,
): boolean {
  return (
    section !== null &&
    currentCleanupSection(workspaceKey, input) === section &&
    archiveStillOk(workspaceKey, shown, input)
  );
}

/** Where an archive was pressed, and the risk its confirmation showed. */
export type ArchivePress =
  /** Cleanup's row button, in the section the row belonged to at the press. */
  | { from: "cleanup"; section: CleanupSectionId | null; shown: ArchiveRisk }
  /** Ship's Landed button. */
  | { from: "ship"; shown: ArchiveRisk }
  /** A row menu in a queue mode. */
  | { from: "menu"; shown: ArchiveRisk };

/** Every queue archive's confirm-time decision; false means refuse with the skipped toast. */
export function archivePressOk(press: ArchivePress, workspaceKey: string, input: CleanupInput): boolean {
  switch (press.from) {
    case "cleanup":
      return cleanupArchiveOk(workspaceKey, press.section, press.shown, input);
    case "ship":
      return shipArchiveOk(workspaceKey, press.shown, input);
    case "menu":
      return archiveStillOk(workspaceKey, press.shown, input);
  }
}

export function captureCleanupHold(workspace: WorkspaceInfo, input: CleanupInput): QueueHold | null {
  const context = contextOf(input);
  const section = bucketOf(context, workspace);
  if (section === null) return null;
  return { workspaceKey: workspace.key, mode: "cleanup", section, activity: idleOf(context, workspace) };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** "2 terminals · 1 script running"; a script's own terminal counts as the script. */
function aliveText(terminals: readonly TerminalInfo[], scripts: readonly ScriptInfo[]): string {
  const scriptTerminals = new Set(scripts.map((script) => script.terminalId));
  const others = terminals.filter((terminal) => !scriptTerminals.has(terminal.id)).length;
  const parts: string[] = [];
  if (others > 0) parts.push(plural(others, "terminal"));
  if (scripts.length > 0) parts.push(`${plural(scripts.length, "script")} running`);
  return parts.join(" · ");
}

const ARCHIVE: QueueAction = { id: "archive", label: "Archive", icon: null, kind: "default", reasons: [] };
const OPEN: QueueAction = { id: "review", label: "Open", icon: null, kind: "default" };

function cleanupRow(context: Context, workspace: WorkspaceInfo, section: CleanupSectionId): QueueRow {
  const { input } = context;
  const facts = factsOf(context, workspace);
  const { pr, git } = facts;
  const name = input.index.projectName.get(workspace.projectKey);
  const project = name === undefined ? null : shortName(name);
  const tail: LinePart[] = [];
  if (facts.idleAt !== null) tail.push(SEPARATOR, text(idleText(facts.idleAt, input.now)));
  if (project !== null) tail.push(SEPARATOR, text(project));
  const after = (parts: LinePart[]): LinePart[] => [...parts, ...tail];
  const badge: LinePart[] = pr ? [{ kind: "pr", pr, words: false }] : [];
  const risk: ArchiveRisk | null = input.health.git
    ? archiveRisk(pr, git)
    : null;
  let line2: LinePart[];
  let line3Parts: LinePart[] | null = null;
  let action: QueueAction | null = null;
  switch (section) {
    case "safe":
      line2 = after([...badge, text("merged")]);
      action = ARCHIVE;
      break;
    case "deleted":
      line2 = after([...badge, text("merged"), SEPARATOR, text("remote branch deleted")]);
      action = { ...ARCHIVE, branchDeleted: true } as QueueAction;
      break;
    case "closed":
      line2 = after([...badge, text("closed, not merged")]);
      action = ARCHIVE;
      break;
    case "idle":
      line2 = after([text("no PR · clean")]);
      action = ARCHIVE;
      break;
    case "holds": {
      const size = sizeGate(input.fields.get(workspace.key)?.diffStat ?? null);
      line2 = [
        { kind: "glyph", icon: "TriangleAlert", tone: "warning", text: null, tooltip: "Holds work" },
        text((risk?.reasons ?? []).join(", ")),
        ...(size ? [size] : []),
      ];
      const lead: LinePart[] = pr ? [...badge, text(pr.state)] : [];
      const rest = lead.length > 0 ? tail : tail.slice(1);
      line3Parts = [...lead, ...rest];
      action = OPEN;
      break;
    }
    case "running": {
      const scripts = runningScripts(git, input.health);
      const hostId = parsePlacementKey(workspace.key)?.hostId;
      const known = hostId !== undefined && input.terminalsKnown.has(hostId);
      const alive = aliveText(facts.terminals, scripts);
      // Without the host's terminals Kill would stop only some of what's alive: none offered.
      line2 = after(
        known
          ? [text(alive)]
          : [...(alive ? [text(alive), SEPARATOR] : []), text("terminals unknown")],
      );
      const targets = known ? killTargets(facts.terminals, scripts) : [];
      if (targets.length > 0)
        action = { id: "kill", label: "Kill", icon: "Terminal", kind: "default", targets };
      break;
    }
  }
  const tooltip = [lineText(line2), line3Parts ? lineText(line3Parts) : null]
    .filter((line) => line)
    .join("\n");
  return {
    line2,
    line3: null,
    action,
    tooltip,
    ...(line3Parts ? { line3Parts } : {}),
    ...(risk ? { risk } : {}),
  };
}

/**
 * A held row keeps the lines of the section it shows in, but takes its action and archive risk
 * from where it belongs now, or has none, so it never offers a stale Archive.
 */
function heldRow(
  context: Context,
  workspace: WorkspaceInfo,
  section: CleanupSectionId,
  current: CleanupSectionId | null,
): QueueRow {
  const row = cleanupRow(context, workspace, section);
  if (current === section) return row;
  const { risk: _held, ...rest } = row;
  if (current === null) return { ...rest, action: null };
  const now = cleanupRow(context, workspace, current);
  return { ...rest, action: now.action, ...(now.risk ? { risk: now.risk } : {}) };
}

function archiveAllAction(workspaceKeys: readonly string[]): QueueAction | null {
  if (workspaceKeys.length < 2) return null;
  return {
    id: "archiveAll",
    label: `Archive all ${workspaceKeys.length}`,
    icon: null,
    kind: "default",
    workspaceKeys,
  };
}

/** The workspaces Archive all takes: the section's rows that are safe to archive now. */
export function archiveAllTargets(section: SectionNode): readonly string[] {
  return section.action?.id === "archiveAll" ? section.action.workspaceKeys : [];
}

/**
 * Archive all after a search: only the rows still shown, and gone below 2. Sections without a
 * change keep their identity.
 */
export function restrictArchiveAll(sections: readonly SectionNode[]): SectionNode[] {
  return sections.map((section) => {
    if (section.action?.id !== "archiveAll") return section;
    const shown = new Set(section.children.map((node) => node.workspaceKey));
    const keys = section.action.workspaceKeys.filter((key) => shown.has(key));
    if (keys.length === section.action.workspaceKeys.length) return section;
    const { action: _old, ...rest } = section;
    const action = archiveAllAction(keys);
    return action ? { ...rest, action } : rest;
  });
}

export interface CleanupResult {
  sections: SectionNode[];
  /** The family whose error hides what's safe: git first, then PR; null when both are healthy. */
  unavailable: "git" | "pr" | null;
  /** Holds work reasons by workspace ref key, for search. */
  searchText: ReadonlyMap<string, string>;
}

/** Longest idle first, then title, then key; an unknown idle time last. */
function longestIdleFirst(
  left: { workspace: WorkspaceInfo; idle: number | null },
  right: { workspace: WorkspaceInfo; idle: number | null },
): number {
  return (
    (left.idle ?? Infinity) - (right.idle ?? Infinity) ||
    compareText(titleOf(left.workspace), titleOf(right.workspace)) ||
    left.workspace.key.localeCompare(right.workspace.key)
  );
}

/**
 * Cleanup's sections, empty ones left out. Held workspaces keep their section and sort value.
 * Safe to archive carries Archive all over the rows that are safe now. Nodes equal to ones in
 * `previous` keep that identity.
 */
export function cleanupSections(
  input: CleanupInput,
  holds: readonly (QueueHold | null)[],
  previous: CleanupResult | null = null,
): CleanupResult {
  const workspaces = activeWorkspaces(input);
  const byKey = new Map(workspaces.map((workspace) => [workspace.key, workspace]));
  const held = holdsByWorkspace(holds, "cleanup");
  const context = contextOf(input);
  const buckets = new Map<
    CleanupSectionId,
    { workspace: WorkspaceInfo; idle: number | null; current: CleanupSectionId | null }[]
  >();
  for (const workspace of workspaces) {
    const hold = held.get(workspace.key);
    const current = bucketOf(context, workspace);
    const id = hold ? (hold.section as CleanupSectionId) : current;
    if (id === null) continue;
    const list = buckets.get(id) ?? [];
    list.push({ workspace, idle: hold ? hold.activity : idleOf(context, workspace), current });
    buckets.set(id, list);
  }
  const reuse = nodeReuser(previous?.sections ?? []);
  const sections: SectionNode[] = [];
  const searchText = new Map<string, string>();
  for (const definition of SECTIONS) {
    const list = buckets.get(definition.id);
    if (!list) continue;
    const key = cleanupSectionKey(definition.id);
    list.sort(longestIdleFirst);
    const rows = list.map(({ workspace, current }) => {
      const queue = heldRow(context, workspace, definition.id, current);
      if (definition.id === "holds" && queue.risk) searchText.set(workspace.key, queue.risk.reasons.join(" "));
      const detail = { ...flatDetail(input, byKey, workspace, "activity"), since: null };
      return reuse(workspaceRow(workspace, `${key}/${workspace.key}`, { detail, queue }));
    });
    const action =
      definition.id === "safe"
        ? archiveAllAction(
            list.filter((item) => item.current === "safe").map((item) => item.workspace.key),
          )
        : null;
    sections.push(
      reuse(
        sectionNode(key, definition.label, definition.icon, rows, {
          tone: definition.tone,
          tooltip: definition.tooltip,
          action,
        }),
      ),
    );
  }
  const unavailable = !input.health.git ? "git" : !input.health.pr ? "pr" : null;
  return { sections, unavailable, searchText };
}

/** "3 of 12 open can go · 2 hold work", counting what's listed: M is every listed row. */
export function cleanupStrip(sections: readonly SectionNode[]): string {
  const count = (id: CleanupSectionId) =>
    sections.find((section) => section.key === cleanupSectionKey(id))?.count ?? 0;
  const go = CAN_GO.reduce((sum, id) => sum + count(id), 0);
  const total = sections.reduce((sum, section) => sum + section.count, 0);
  return `${go} of ${total} open can go · ${count("holds")} hold work`;
}

/** Shown above Still running while a family is in error. */
export function cleanupNotice(unavailable: "git" | "pr"): { title: string; body: string } {
  const what = unavailable === "git" ? "Git status" : "Pull request status";
  return {
    title: "Can’t tell what’s safe to archive",
    body: `${what} is unavailable. Check the workspace, then archive it from Folders.`,
  };
}

export function cleanupEmpty(searching: boolean): { title: string; body: null } {
  return { title: searching ? "No matches" : "Nothing to clean up", body: null };
}

export const CLEANUP_FOOTER =
  "Not listed: pinned, main checkouts, working or waiting agents, coordinators with live workers.";

// ------------------------------------------------------------------ runners

export interface BulkTarget {
  key: string;
  name: string;
}

export interface BulkOutcome {
  archived: number;
  failed: { name: string; error: string }[];
  skipped: number;
  /** How many the run was given. */
  total: number;
  /** It stopped before the end: the view went away. */
  stopped: boolean;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Archives the targets one at a time, in order, and keeps going after a failure. Each is
 * re-checked on current data when its turn comes; one that no longer passes is skipped. A
 * rejection or a result with `error` is a failure. Once `stopped` says so it takes no more.
 */
export async function runBulkArchive(
  targets: readonly BulkTarget[],
  deps: {
    stillSafe(key: string): boolean;
    archive(key: string): Promise<{ error: string | null }>;
    stopped?(): boolean;
  },
): Promise<BulkOutcome> {
  const outcome: BulkOutcome = {
    archived: 0,
    failed: [],
    skipped: 0,
    total: targets.length,
    stopped: false,
  };
  for (const target of targets) {
    if (deps.stopped?.()) {
      outcome.stopped = true;
      break;
    }
    if (!deps.stillSafe(target.key)) {
      outcome.skipped += 1;
      continue;
    }
    try {
      const result = await deps.archive(target.key);
      if (result.error) outcome.failed.push({ name: target.name, error: result.error });
      else outcome.archived += 1;
    } catch (error) {
      outcome.failed.push({ name: target.name, error: errorText(error) });
    }
  }
  return outcome;
}

function sentence(message: string): string {
  return /[.!?]$/.test(message) ? message : `${message}.`;
}

/** An error toast when anything failed or nothing was archived. */
export function bulkArchiveToast(outcome: BulkOutcome): { message: string; error: boolean } {
  const { archived, failed, skipped } = outcome;
  let message: string;
  if (failed.length === 0) message = `Archived ${plural(archived, "workspace")}`;
  else {
    const first = failed[0]!;
    message = `Archived ${archived} of ${archived + failed.length}. Couldn’t archive “${first.name}”: ${first.error}`;
    if (failed.length > 1) message += ` and ${failed.length - 1} more`;
  }
  if (skipped > 0) message = `${sentence(message)} Skipped ${skipped} that changed.`;
  if (outcome.stopped)
    message = `Stopped after ${archived + failed.length + skipped} of ${outcome.total}. ${message}`;
  return { message, error: failed.length > 0 || archived === 0 };
}

export interface KillOutcome {
  killed: number;
  total: number;
  /** The first failure's message, or null. */
  error: string | null;
}

/**
 * At confirm, the Kill targets still alive on current data, and how many are gone. A target
 * whose source can't be read (the host's terminals, or the git family for scripts) stays.
 */
export function liveKillTargets(
  workspaceKey: string,
  targets: readonly KillTarget[],
  input: CleanupInput,
): { live: KillTarget[]; gone: number } {
  const hostId = parsePlacementKey(workspaceKey)?.hostId;
  const terminalsKnown = hostId !== undefined && input.terminalsKnown.has(hostId);
  const git = input.health.git ? (input.gits.get(workspaceKey) ?? null) : null;
  const alive = new Set([
    ...(input.terminals.get(workspaceKey) ?? NO_TERMINALS).map((terminal) => terminal.id),
    ...runningScripts(git, input.health).flatMap((script) => script.terminalId ?? []),
  ]);
  const live = targets.filter((target) => {
    const unknown = target.terminalKey === null ? !input.health.git : !terminalsKnown;
    return unknown || alive.has(target.terminalId);
  });
  return { live, gone: targets.length - live.length };
}

/**
 * Kills each target in order and keeps going after a failure. `gone` targets died before the
 * confirm and count as killed.
 */
export async function runKills(
  targets: readonly KillTarget[],
  kill: (target: KillTarget) => Promise<void>,
  gone = 0,
): Promise<KillOutcome> {
  const outcome: KillOutcome = { killed: gone, total: targets.length + gone, error: null };
  for (const target of targets) {
    try {
      await kill(target);
      outcome.killed += 1;
    } catch (error) {
      outcome.error ??= errorText(error);
    }
  }
  return outcome;
}

export function killToast(outcome: KillOutcome): { message: string; error: boolean } {
  const { killed, total, error } = outcome;
  if (error === null) return { message: `Killed ${plural(killed, "terminal")}`, error: false };
  if (killed === 0) return { message: `Couldn’t kill terminals: ${error}`, error: true };
  return { message: `Killed ${killed} of ${total} terminals. ${error}`, error: true };
}

/** Kill on a workspace whose host is gone. */
export function killUnavailableToast(): { message: string; error: boolean } {
  return killToast({ killed: 0, total: 0, error: "the workspace isn’t available any more" });
}

/** A single Archive whose row left its section between the press and the confirm. */
export function archiveSkippedToast(name: string): { message: string; error: boolean } {
  return { message: `Didn’t archive “${name}”: it changed. Check it and try again.`, error: true };
}
