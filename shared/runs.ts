import { type BulkTarget, liveCoordinators } from "./cleanup";
import type { AgentDetail, QueueFields } from "./entities";
import { type ArchiveData, type ArchiveRisk, archiveRisk, feedReady } from "./git";
import type { FeedHealth, PrInfo } from "./pr";
import { ciGlyph, ciTooltip } from "./pr";
import { RETRY_PROMPT, STATUS_PROMPT, agentsByWorkspace, needsAnswer, primaryAgent } from "./prompts";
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
import type { TreeRow, WorkspaceDetail, WorkspaceInfo, WorkspaceNode } from "./tree";
import {
  type SectionNode,
  type ViewInput,
  activeWorkspaces,
  compareText,
  lastActivity,
  nodeReuser,
  rowPusher,
  sectionNode,
  shortName,
  titleOf,
  workspaceRow,
} from "./views";
import { sameValue } from "./equal";

// Runs: each coordinator's run, how far along it is, and which worker holds it up.

export type RunsSectionId = "active" | "gone" | "finished";

const SECTIONS: readonly {
  id: RunsSectionId;
  label: string;
  icon: string;
  tone: Indicator | null;
  tooltip: string | null;
}[] = [
  { id: "active", label: "Active", icon: "Workflow", tone: "running", tooltip: null },
  {
    id: "gone",
    label: "Coordinator gone",
    icon: "TriangleAlert",
    tone: "needs_input",
    tooltip: "The coordinator agent no longer resolves",
  },
  { id: "finished", label: "Finished", icon: "CircleCheck", tone: null, tooltip: null },
];

export function runsSectionKey(id: RunsSectionId): string {
  return `section:runs:${id}`;
}

/** A run's block: its header row, which toggles the block. */
export function runBlockKey(workspaceKey: string): string {
  return `section:runs:run:${workspaceKey}`;
}

/** The fold of a run's or worker's done workers. */
export function doneFoldKey(workspaceKey: string): string {
  return `section:runs:done:${workspaceKey}`;
}

function workerKey(workspaceKey: string): string {
  return `runs:worker:${workspaceKey}`;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

// ------------------------------------------------------------------ structure

export interface Run {
  root: WorkspaceInfo;
  /** Each workspace's direct workers, by workspace key; unordered. */
  workersOf: ReadonlyMap<string, readonly WorkspaceInfo[]>;
  /** Every worker below the root, at any depth. */
  members: readonly WorkspaceInfo[];
}

export interface RunStructure {
  runs: Run[];
  /** Workspaces whose parent agent doesn't resolve and that have no workers. */
  gone: WorkspaceInfo[];
  /** Listed workspaces in no run and not coordinator gone. */
  outside: number;
}

/**
 * Runs from coordinator nesting (`coordinatorMap`): a root is a listed workspace with workers
 * whose own coordinator doesn't resolve (none, unlisted, or a cycle); its members are every
 * worker below it.
 */
export function findRuns(input: ViewInput): RunStructure {
  const workspaces = activeWorkspaces(input);
  const workersOf = new Map<string, WorkspaceInfo[]>();
  for (const workspace of workspaces) {
    const coordinator = input.coordinators.get(workspace.key);
    if (coordinator === undefined) continue;
    const list = workersOf.get(coordinator) ?? [];
    list.push(workspace);
    workersOf.set(coordinator, list);
  }
  const runs: Run[] = [];
  const gone: WorkspaceInfo[] = [];
  const inRun = new Set<string>();
  for (const workspace of workspaces) {
    if (input.coordinators.has(workspace.key)) continue;
    if (!workersOf.has(workspace.key)) {
      if (workspace.parentAgentKey !== null) gone.push(workspace);
      continue;
    }
    const members: WorkspaceInfo[] = [];
    const seen = new Set<string>([workspace.key]);
    const collect = (key: string) => {
      for (const worker of workersOf.get(key) ?? []) {
        if (seen.has(worker.key)) continue;
        seen.add(worker.key);
        members.push(worker);
        collect(worker.key);
      }
    };
    collect(workspace.key);
    for (const key of seen) inRun.add(key);
    runs.push({ root: workspace, workersOf, members });
  }
  const goneKeys = new Set(gone.map((workspace) => workspace.key));
  const outside = workspaces.filter(
    (workspace) => !inRun.has(workspace.key) && !goneKeys.has(workspace.key),
  ).length;
  return { runs, gone, outside };
}

/** The run rooted at `rootKey`, or null when that workspace roots none. */
export function findRun(rootKey: string, input: ViewInput): Run | null {
  return findRuns(input).runs.find((run) => run.root.key === rootKey) ?? null;
}

/**
 * The run's coordinator agent: an open parent agent its direct workers name, latest active
 * first.
 */
export function coordinatorAgent(run: Run, agents: readonly AgentDetail[]): AgentDetail | null {
  const named = new Set(
    (run.workersOf.get(run.root.key) ?? []).flatMap((worker) => worker.parentAgentKey ?? []),
  );
  const candidates = agents
    .filter((agent) => named.has(agent.key) && agent.status !== "closed")
    .sort(
      (left, right) =>
        (right.lastActivityAt ?? -Infinity) - (left.lastActivityAt ?? -Infinity) ||
        left.key.localeCompare(right.key),
    );
  return candidates[0] ?? null;
}

// ------------------------------------------------------------------ bar

const BAR_ORDER: readonly Indicator[] = ["needs_input", "failed", "attention", "running", "waiting", "done"];
const BAR_WORD: Record<Indicator, string> = {
  needs_input: "need you",
  failed: "failed",
  attention: "to review",
  running: "working",
  waiting: "waiting",
  done: "done",
};

/** One segment per status among the members, in bar order, and the summary text. */
export function runBar(indicators: readonly Indicator[]): {
  segments: { indicator: Indicator; count: number }[];
  summary: string;
} {
  const counts = new Map<Indicator, number>();
  for (const indicator of indicators) counts.set(indicator, (counts.get(indicator) ?? 0) + 1);
  const segments = BAR_ORDER.flatMap((indicator) => {
    const count = counts.get(indicator) ?? 0;
    return count > 0 ? [{ indicator, count }] : [];
  });
  const words = segments.map(({ indicator, count }) => `${count} ${BAR_WORD[indicator]}`);
  return { segments, summary: [plural(indicators.length, "worker"), ...words].join(" · ") };
}

// ------------------------------------------------------------------ order

const RUN_RANK: Record<Indicator, number> = {
  needs_input: 0,
  failed: 1,
  running: 2,
  waiting: 3,
  attention: 4,
  done: 5,
};

function oldestFirst(left: number | null, right: number | null): number {
  return (left ?? Infinity) - (right ?? Infinity);
}

function newestFirst(left: number | null, right: number | null): number {
  return (right ?? -Infinity) - (left ?? -Infinity);
}

function byName(left: WorkspaceInfo, right: WorkspaceInfo): number {
  return compareText(titleOf(left), titleOf(right)) || left.key.localeCompare(right.key);
}

// ------------------------------------------------------------------ sections

export interface RunsInput extends ViewInput, ArchiveData {
  /** PRs by workspace ref key; empty while the PR family is in error. */
  prs: ReadonlyMap<string, PrInfo>;
  health: FeedHealth;
  /** Agent snapshots: the coordinator agent and each worker's prompt target. */
  agents: readonly AgentDetail[];
  /** Kind by workspace ref key: Archive run keeps all but worktrees. */
  fields: ReadonlyMap<string, QueueFields>;
}

export interface RunsResult {
  sections: SectionNode[];
  /** Worker node keys that fold as done: done themselves, and every worker below them. */
  done: ReadonlySet<string>;
  /** Workspace keys whose PR is merged; empty while the PR family is in error. */
  merged: ReadonlySet<string>;
  /** Block keys of finished runs: they start collapsed. */
  finished: ReadonlySet<string>;
  /** Listed workspaces in no run and not coordinator gone, for the footer. */
  outside: number;
}

/** Where a workspace sorts: held values while its hold applies, else its own. */
interface Placement {
  indicator: Indicator;
  since: number | null;
}

interface Context {
  input: RunsInput;
  agentsOf: ReadonlyMap<string, readonly AgentDetail[]>;
  held: ReadonlyMap<string, QueueHold>;
}

const ANSWER: QueueAction = { id: "answer", label: "Answer", icon: null, kind: "primary" };
const REVIEW: QueueAction = { id: "review", label: "Review", icon: null, kind: "default" };

function prOf(input: RunsInput, workspace: WorkspaceInfo): PrInfo | null {
  return input.health.pr ? (input.prs.get(workspace.key) ?? null) : null;
}

function riskOf(input: RunsInput, workspace: WorkspaceInfo): ArchiveRisk | null {
  if (!input.health.git) return null;
  return archiveRisk(prOf(input, workspace), input.gits.get(workspace.key) ?? null);
}

/** The PR badge and the CI glyph, those that apply. */
function prParts(pr: PrInfo | null): LinePart[] {
  if (pr === null) return [];
  const parts: LinePart[] = [{ kind: "pr", pr, words: true }];
  if (pr.ci)
    parts.push({
      kind: "glyph",
      icon: ciGlyph(pr.ci.state),
      tone: pr.ci.state === "passed" ? "success" : pr.ci.state === "failed" ? "danger" : "warning",
      text: null,
      tooltip: ciTooltip(pr.ci),
    });
  return parts;
}

function projectShort(input: RunsInput, workspace: WorkspaceInfo): string | null {
  const name = input.index.projectName.get(workspace.projectKey);
  return name === undefined ? null : shortName(name);
}

function rowDetail(
  input: RunsInput,
  workspace: WorkspaceInfo,
  since: number | null,
  sinceKind: WorkspaceDetail["sinceKind"],
): WorkspaceDetail {
  return {
    context: input.index.context.get(workspace.projectKey) ?? null,
    inline: projectShort(input, workspace),
    since,
    sinceKind,
    workerOf: null,
    hidePin: false,
  };
}

function queueRow(
  input: RunsInput,
  workspace: WorkspaceInfo,
  fields: Omit<QueueRow, "tooltip" | "line3" | "action"> & Partial<Pick<QueueRow, "line3" | "action">>,
): QueueRow {
  const risk = riskOf(input, workspace);
  const line3 = fields.line3 ?? null;
  const tooltip = [lineText(fields.line2), line3?.text ?? null].filter((line) => line).join("\n");
  return { ...fields, line3, action: fields.action ?? null, tooltip, ...(risk ? { risk } : {}) };
}

/** A worker's trailing action by its live status; null shows its time in that status. */
function workerAction(context: Context, workspace: WorkspaceInfo): QueueAction | null {
  switch (workspace.indicator) {
    case "needs_input":
      return ANSWER;
    case "failed": {
      const agent = primaryAgent(context.agentsOf.get(workspace.key) ?? [], workspace.key, "retry");
      if (needsAnswer(workspace.indicator, agent)) return ANSWER;
      return agent === null
        ? null
        : { id: "prompt", label: "Retry", icon: "RotateCw", kind: "primary", prompt: RETRY_PROMPT, agentKey: agent.key };
    }
    case "attention":
      return REVIEW;
    default:
      return null;
  }
}

/** Every workspace of a run, run first, then workers in display order (depth first). */
function treeOrder(run: Run, order: (workers: readonly WorkspaceInfo[]) => WorkspaceInfo[]): WorkspaceInfo[] {
  const result: WorkspaceInfo[] = [run.root];
  const seen = new Set([run.root.key]);
  const visit = (key: string) => {
    for (const worker of order(run.workersOf.get(key) ?? [])) {
      if (seen.has(worker.key)) continue;
      seen.add(worker.key);
      result.push(worker);
      visit(worker.key);
    }
  };
  visit(run.root.key);
  return result;
}

/** Status rank, then oldest in its status, then name: the order workers show in. */
function sortWorkers(
  workers: readonly WorkspaceInfo[],
  place: (workspace: WorkspaceInfo) => Placement,
): WorkspaceInfo[] {
  return workers
    .map((workspace) => ({ workspace, placement: place(workspace) }))
    .sort(
      (left, right) =>
        RUN_RANK[left.placement.indicator] - RUN_RANK[right.placement.indicator] ||
        oldestFirst(left.placement.since, right.placement.since) ||
        byName(left.workspace, right.workspace),
    )
    .map(({ workspace }) => workspace);
}

function livePlacement(workspace: WorkspaceInfo): Placement {
  return { indicator: workspace.indicator, since: workspace.statusEnteredAt };
}

/** Run root on live data, every member done too. */
function liveFinished(run: Run): boolean {
  return run.root.indicator === "done" && run.members.every((member) => member.indicator === "done");
}

function runActivity(run: Run): number | null {
  let latest: number | null = null;
  for (const workspace of [run.root, ...run.members]) {
    const at = lastActivity(workspace);
    if (at !== null && (latest === null || at > latest)) latest = at;
  }
  return latest;
}

interface BuiltRun {
  node: WorkspaceNode;
  section: "active" | "finished";
  rank: number;
  activity: number | null;
}

function buildRun(context: Context, run: Run, done: Set<string>): BuiltRun {
  const { input, held } = context;
  const place = (workspace: WorkspaceInfo): Placement => {
    const hold = held.get(workspace.key);
    return hold?.section === "worker" && hold.indicator !== undefined
      ? { indicator: hold.indicator, since: hold.activity }
      : livePlacement(workspace);
  };
  const subtreeDone = (workspace: WorkspaceInfo): boolean =>
    place(workspace).indicator === "done" &&
    (run.workersOf.get(workspace.key) ?? []).every(subtreeDone);

  const workerNode = (workspace: WorkspaceInfo): WorkspaceNode => {
    const workers = sortWorkers(run.workersOf.get(workspace.key) ?? [], place).map(workerNode);
    const action = workerAction(context, workspace);
    const project = projectShort(input, workspace);
    const line2: LinePart[] = [...prParts(prOf(input, workspace)), ...(project ? [text(project)] : [])];
    if (workers.length > 0) line2.push(SEPARATOR, text(plural(workers.length, "sub-worker")));
    const key = workerKey(workspace.key);
    if (subtreeDone(workspace)) done.add(key);
    return workspaceRow(workspace, key, {
      detail: rowDetail(input, workspace, action ? null : workspace.statusEnteredAt, "status"),
      workers,
      queue: queueRow(input, workspace, { line2, action }),
    });
  };

  const root = run.root;
  const rootHold = held.get(root.key);
  const rootHeld = rootHold && (rootHold.section === "active" || rootHold.section === "finished") ? rootHold : null;
  const placedFinished =
    place(root).indicator === "done" && run.members.every((member) => place(member).indicator === "done");
  const section = rootHeld ? (rootHeld.section as "active" | "finished") : placedFinished ? "finished" : "active";

  const workers = sortWorkers(run.workersOf.get(root.key) ?? [], place).map(workerNode);
  const bar = runBar(run.members.map((member) => member.indicator));
  const context2 = input.index.context.get(root.projectKey) ?? null;
  const node = workspaceRow(root, runBlockKey(root.key), {
    detail: rowDetail(input, root, root.createdAt, "age"),
    workers,
    queue: queueRow(input, root, {
      line2: context2 === null ? [] : [text(context2)],
      line3: { text: bar.summary, tone: "muted" },
      bar: { segments: bar.segments, label: bar.summary },
      actions: headerActions(context, run),
      fixed: true,
      strong: true,
    }),
  });
  return {
    node,
    section,
    rank: RUN_RANK[rootHeld?.indicator ?? root.indicator],
    activity: rootHeld?.section === "finished" ? rootHeld.activity : runActivity(run),
  };
}

/**
 * A run's buttons on live data. A finished run offers Archive run while its feed is ready and
 * something can go; an active one Answer while its coordinator waits, else Ask for status to
 * the coordinator agent.
 */
function headerActions(context: Context, run: Run): QueueAction[] {
  if (liveFinished(run)) {
    const plan = runArchivePlan(run, context.input);
    return plan && plan.targets.length > 0
      ? [
          {
            id: "archiveRun",
            label: `Archive run (${run.members.length + 1})`,
            icon: "Archive",
            kind: "default",
            rootKey: run.root.key,
          },
        ]
      : [];
  }
  const agent = coordinatorAgent(run, context.input.agents);
  if (needsAnswer(run.root.indicator, agent)) return [ANSWER];
  if (agent === null) return [];
  return [
    { id: "prompt", label: "Ask for status", icon: "Send", kind: "default", prompt: STATUS_PROMPT, agentKey: agent.key },
  ];
}

function goneNode(input: RunsInput, workspace: WorkspaceInfo): WorkspaceNode {
  const context = input.index.context.get(workspace.projectKey) ?? null;
  const line2: LinePart[] = [...prParts(prOf(input, workspace)), ...(context ? [text(context)] : [])];
  return workspaceRow(workspace, `${runsSectionKey("gone")}/${workspace.key}`, {
    detail: rowDetail(input, workspace, null, "status"),
    queue: queueRow(input, workspace, { line2, action: REVIEW }),
  });
}

/**
 * Runs' sections, empty ones left out: Active, Coordinator gone, Finished. A held workspace (the
 * opened one, the one with an open composer) sorts by its held values; a held worker keeps its
 * run where it was. Rows, their actions and the bar follow live data. Nodes equal to ones in
 * `previous` keep that identity.
 */
export function runsSections(
  input: RunsInput,
  holds: readonly (QueueHold | null)[],
  previous: RunsResult | null = null,
): RunsResult {
  const structure = findRuns(input);
  const context: Context = {
    input,
    agentsOf: agentsByWorkspace(input.agents),
    held: holdsByWorkspace(holds, "runs"),
  };
  const done = new Set<string>();
  const built = structure.runs.map((run) => buildRun(context, run, done));
  const active = built
    .filter((item) => item.section === "active")
    .sort(
      (left, right) =>
        left.rank - right.rank ||
        oldestFirst(left.node.detail?.since ?? null, right.node.detail?.since ?? null) ||
        compareText(left.node.title, right.node.title) ||
        left.node.workspaceKey.localeCompare(right.node.workspaceKey),
    );
  const finishedRuns = built
    .filter((item) => item.section === "finished")
    .sort(
      (left, right) =>
        newestFirst(left.activity, right.activity) ||
        compareText(left.node.title, right.node.title) ||
        left.node.workspaceKey.localeCompare(right.node.workspaceKey),
    );
  const goneSince = (workspace: WorkspaceInfo) => {
    const hold = context.held.get(workspace.key);
    return hold?.section === "gone" ? hold.activity : workspace.statusEnteredAt;
  };
  const gone = structure.gone
    .slice()
    .sort((left, right) => oldestFirst(goneSince(left), goneSince(right)) || byName(left, right))
    .map((workspace) => goneNode(input, workspace));

  const reuse = nodeReuser(previous?.sections ?? []);
  const children: Record<RunsSectionId, WorkspaceNode[]> = {
    active: active.map((item) => item.node),
    gone,
    finished: finishedRuns.map((item) => item.node),
  };
  const sections: SectionNode[] = [];
  for (const definition of SECTIONS) {
    const rows = children[definition.id];
    if (rows.length === 0) continue;
    sections.push(
      reuse(
        sectionNode(runsSectionKey(definition.id), definition.label, definition.icon, rows.map(reuse), {
          tone: definition.tone,
          tooltip: definition.tooltip,
        }),
      ),
    );
  }
  const merged = new Set<string>();
  if (input.health.pr)
    for (const [workspaceKey, pr] of input.prs) if (pr.state === "merged") merged.add(workspaceKey);
  return {
    sections,
    done,
    merged,
    finished: new Set(finishedRuns.map((item) => item.node.key)),
    outside: structure.outside,
  };
}

// ------------------------------------------------------------------ rows

/**
 * Runs' rows: section headers at depth 0, run headers at 1, workers below them with a guide.
 * Sub-workers always show under their worker. Each parent's done workers (`result.done`) fold
 * into one "N done · M merged" row after the others, unless every worker is done. A row equal
 * to one in `previous` is that same object.
 */
export function flattenRuns(
  sections: readonly SectionNode[],
  isOpen: (key: string) => boolean,
  result: Pick<RunsResult, "done" | "merged">,
  previous: readonly TreeRow[] = [],
): TreeRow[] {
  const rows: TreeRow[] = [];
  const push = rowPusher(rows, previous);
  const folds = new Map<string, SectionNode>();
  for (const row of previous) if (row.kind === "section" && row.node.fold) folds.set(row.key, row.node);
  const base = { aggregate: null } as const;

  const workerRow = (node: WorkspaceNode, depth: number, parentKey: string, guides: number[]) => {
    push({ ...base, kind: "workspace", key: node.key, depth, parentKey, guides, expandable: false, expanded: false, node });
    if (node.workers.length > 0) visitWorkers(node, depth + 1, [...guides, depth]);
  };
  const visitWorkers = (parent: WorkspaceNode, depth: number, guides: number[]) => {
    const live = parent.workers.filter((node) => !result.done.has(node.key));
    const finished = parent.workers.filter((node) => result.done.has(node.key));
    for (const node of live) workerRow(node, depth, parent.key, guides);
    if (finished.length === 0) return;
    if (live.length > 0) {
      const key = doneFoldKey(parent.workspaceKey);
      const merged = finished.filter((node) => result.merged.has(node.workspaceKey)).length;
      const label = merged > 0 ? `${finished.length} done · ${merged} merged` : `${finished.length} done`;
      const fresh: SectionNode = { ...sectionNode(key, label, "", finished), fold: true };
      const old = folds.get(key);
      const node = old !== undefined && sameValue(old, fresh) ? old : fresh;
      const expanded = isOpen(key);
      push({ ...base, kind: "section", key, depth, parentKey: parent.key, guides, expandable: true, expanded, node });
      if (!expanded) return;
    }
    for (const node of finished) workerRow(node, depth, parent.key, guides);
  };

  for (const section of sections) {
    const expanded = isOpen(section.key);
    push({ ...base, kind: "section", key: section.key, depth: 0, parentKey: null, guides: [], expandable: true, expanded, node: section });
    if (!expanded) continue;
    for (const node of section.children) {
      const expandable = node.workers.length > 0;
      const open = expandable && isOpen(node.key);
      push({ ...base, kind: "workspace", key: node.key, depth: 1, parentKey: section.key, guides: [], expandable, expanded: open, node });
      if (open) visitWorkers(node, 2, [1]);
    }
  }
  return rows;
}

/** Folds to open while searching: those holding a done worker that matches, or one below it. */
export function runsFoldsToOpen(
  sections: readonly SectionNode[],
  matches: ReadonlySet<string>,
  done: ReadonlySet<string>,
): string[] {
  const keys: string[] = [];
  const matchesBelow = (node: WorkspaceNode): boolean =>
    matches.has(node.key) || node.workers.some(matchesBelow);
  const visit = (parent: WorkspaceNode) => {
    if (parent.workers.some((node) => done.has(node.key) && matchesBelow(node)))
      keys.push(doneFoldKey(parent.workspaceKey));
    for (const node of parent.workers) visit(node);
  };
  for (const section of sections) for (const node of section.children) visit(node);
  return keys;
}

// ------------------------------------------------------------------ holds

/**
 * The hold for an opened workspace: a run root keeps its section and status, a worker its
 * status and time in it, a coordinator-gone row its time; null outside Runs' rows.
 */
export function captureRunsHold(workspace: WorkspaceInfo, input: RunsInput): QueueHold | null {
  const structure = findRuns(input);
  for (const run of structure.runs) {
    if (run.root.key === workspace.key)
      return {
        workspaceKey: workspace.key,
        mode: "runs",
        section: liveFinished(run) ? "finished" : "active",
        activity: runActivity(run),
        indicator: workspace.indicator,
      };
    if (run.members.some((member) => member.key === workspace.key))
      return {
        workspaceKey: workspace.key,
        mode: "runs",
        section: "worker",
        activity: workspace.statusEnteredAt,
        indicator: workspace.indicator,
      };
  }
  if (structure.gone.some((item) => item.key === workspace.key))
    return { workspaceKey: workspace.key, mode: "runs", section: "gone", activity: workspace.statusEnteredAt };
  return null;
}

// ------------------------------------------------------------------ Archive run

export interface RunArchivePlan {
  rootKey: string;
  /** The run's display name. */
  root: string;
  rootArchived: boolean;
  /** What it archives, by name: the run first when it goes, then tree order. */
  names: string[];
  /** What it archives, in archive order: workers below their coordinators first, the run last. */
  targets: BulkTarget[];
  keptWork: string[];
  keptPinned: string[];
  keptMain: string[];
}

/**
 * Pinned; a main checkout (any kind but a worktree, unknown included, as Cleanup never lists
 * them); or holding work: unpushed, unknown, or merged with its remote branch gone.
 */
function keptFor(input: RunsInput, workspace: WorkspaceInfo): "pinned" | "main" | "work" | null {
  if (workspace.pinnedAt !== null) return "pinned";
  if (input.fields.get(workspace.key)?.kind !== "worktree") return "main";
  const risk = archiveRisk(input.prs.get(workspace.key) ?? null, input.gits.get(workspace.key) ?? null);
  return risk.reasons.length > 0 || risk.branchDeleted ? "work" : null;
}

/**
 * An agent started by one of the run's own agents is still at work: it may sit in a workspace
 * that isn't listed (another host, or not loaded yet), so the run isn't finished.
 */
function agentsBusyUnder(rootKey: string, agents: readonly AgentDetail[]): boolean {
  const own = new Set(agents.filter((agent) => agent.workspaceKey === rootKey).map((agent) => agent.key));
  return agents.some(
    (agent) =>
      agent.parentAgentKey !== null &&
      own.has(agent.parentAgentKey) &&
      agent.status !== "idle" &&
      agent.status !== "closed",
  );
}

/**
 * What Archive run takes for `run`, on the data given: null unless the run is finished and its
 * feed loaded and healthy. Archiving goes deepest first, so each member is still in the run when
 * its turn comes.
 */
export function runArchivePlan(run: Run, input: RunsInput): RunArchivePlan | null {
  const rootKey = run.root.key;
  if (
    !liveFinished(run) ||
    agentsBusyUnder(rootKey, input.agents) ||
    ![run.root, ...run.members].every((workspace) => feedReady(workspace.key, input))
  )
    return null;
  const ordered = treeOrder(run, (workers) => sortWorkers(workers, livePlacement));
  const archive = new Set<string>();
  const keptWork: string[] = [];
  const keptPinned: string[] = [];
  const keptMain: string[] = [];
  for (const workspace of ordered) {
    const kept = keptFor(input, workspace);
    if (kept === "pinned") keptPinned.push(titleOf(workspace));
    else if (kept === "main") keptMain.push(titleOf(workspace));
    else if (kept === "work") keptWork.push(titleOf(workspace));
    else archive.add(workspace.key);
  }
  const postOrder: WorkspaceInfo[] = [];
  const visit = (workspace: WorkspaceInfo) => {
    for (const worker of sortWorkers(run.workersOf.get(workspace.key) ?? [], livePlacement)) visit(worker);
    postOrder.push(workspace);
  };
  visit(run.root);
  return {
    rootKey,
    root: titleOf(run.root),
    rootArchived: archive.has(rootKey),
    names: ordered.filter((workspace) => archive.has(workspace.key)).map(titleOf),
    targets: postOrder
      .filter((workspace) => archive.has(workspace.key))
      .map((workspace) => ({ key: workspace.key, name: titleOf(workspace) })),
    keptWork,
    keptPinned,
    keptMain,
  };
}

/** The listed workspaces below `rootKey`, at any depth. */
function membersOf(
  rootKey: string,
  workspaces: readonly WorkspaceInfo[],
  coordinators: ReadonlyMap<string, string>,
): WorkspaceInfo[] {
  return workspaces.filter((workspace) => {
    const seen = new Set<string>([workspace.key]);
    let above = coordinators.get(workspace.key);
    while (above !== undefined && above !== rootKey && !seen.has(above)) {
      seen.add(above);
      above = coordinators.get(above);
    }
    return above === rootKey;
  });
}

/**
 * One Archive run target at its turn, on current data: the run is still finished (listed, done,
 * no worker in it busy, no agent under its agents busy); the feed is loaded and healthy on every member's host; the target is the
 * run or still below it, done, unpinned and holds nothing; and no worker below it is busy.
 * Anything else is skipped.
 */
export function runArchiveStillOk(workspaceKey: string, rootKey: string, input: RunsInput): boolean {
  if (!feedReady(rootKey, input)) return false;
  const workspaces = activeWorkspaces(input);
  const live = liveCoordinators(workspaces, input.coordinators);
  const root = workspaces.find((item) => item.key === rootKey);
  if (!root || root.indicator !== "done" || live.has(rootKey) || agentsBusyUnder(rootKey, input.agents))
    return false;
  const members = membersOf(rootKey, workspaces, input.coordinators);
  if (!members.every((member) => feedReady(member.key, input))) return false;
  const workspace = workspaceKey === rootKey ? root : members.find((item) => item.key === workspaceKey);
  if (!workspace || workspace.indicator !== "done" || keptFor(input, workspace) !== null) return false;
  return !live.has(workspaceKey);
}

// ------------------------------------------------------------------ strip, footer, empty

/** "2 runs active · 1 finished", counting the runs listed. */
export function runsStrip(sections: readonly SectionNode[]): string {
  const count = (id: RunsSectionId) =>
    sections.find((section) => section.key === runsSectionKey(id))?.children.length ?? 0;
  return `${plural(count("active"), "run")} active · ${count("finished")} finished`;
}

export function runsFooter(outside: number): string {
  return `${plural(outside, "workspace")} outside any run. See All open.`;
}

export function runsEmpty(searching: boolean): { title: string; body: null } {
  return { title: searching ? "No matches" : "No coordinator runs", body: null };
}
