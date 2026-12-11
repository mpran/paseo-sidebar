import type { AgentDetail, QueueFields } from "./entities";
import { type ArchiveRisk, type GitInfo, archiveRisk, archiveStillOk, feedReady, unpushed } from "./git";
import type { FeedHealth, PrInfo } from "./pr";
import {
  OPEN_PR_PROMPT,
  agentsByWorkspace,
  checkNames,
  fixPrompt,
  needsAnswer,
  primaryAgent,
} from "./prompts";
import {
  type LinePart,
  type QueueAction,
  type QueueHold,
  type QueueRow,
  SEPARATOR,
  gates,
  holdsByWorkspace,
  lineText,
  sizeGate,
  text,
} from "./queues";
import { type Indicator, isWorking } from "./status";
import type { DiffStat, WorkspaceInfo, WorkspaceKind } from "./tree";
import {
  type SectionNode,
  type ViewInput,
  activeWorkspaces,
  compareText,
  flatDetail,
  lastActivity,
  nodeReuser,
  sectionNode,
  shortName,
  titleOf,
  workspaceRow,
} from "./views";

// Ship: every pull request by what stands between it and merge, plus unpushed work without one.

export type ShipSectionId = "merge" | "review" | "blocked" | "nopr" | "flight" | "landed";

const SECTIONS: readonly { id: ShipSectionId; label: string; icon: string; tone: Indicator | null }[] = [
  { id: "merge", label: "Ready to merge", icon: "GitMerge", tone: "attention" },
  { id: "review", label: "Needs your review", icon: "Eye", tone: "attention" },
  { id: "blocked", label: "Blocked", icon: "CircleX", tone: "failed" },
  { id: "nopr", label: "No PR yet", icon: "GitBranch", tone: null },
  { id: "flight", label: "In flight", icon: "CircleDashed", tone: "running" },
  { id: "landed", label: "Landed", icon: "Archive", tone: null },
];

export function shipSectionKey(id: ShipSectionId): string {
  return `section:ship:${id}`;
}

/**
 * The first matching section, or null when Ship doesn't list the workspace. The PR rules apply
 * only with a PR; without one, a finished worktree with unpushed work has No PR yet.
 */
export function shipBucket(
  workspace: { indicator: Indicator; kind: WorkspaceKind | null },
  pr: PrInfo | null,
  git: GitInfo | null,
): ShipSectionId | null {
  if (pr === null) {
    const finished = workspace.indicator === "done" || workspace.indicator === "attention";
    return finished && workspace.kind === "worktree" && unpushed(git).reasons.length > 0
      ? "nopr"
      : null;
  }
  if (pr.state === "merged" || pr.state === "closed") return "landed";
  if (
    isWorking(workspace.indicator) ||
    pr.state === "draft" ||
    (pr.ci?.state === "running" && workspace.indicator !== "failed")
  )
    return "flight";
  if (pr.ci?.state === "failed" || pr.mergeable === "CONFLICTING" || pr.review === "changes_requested")
    return "blocked";
  return pr.review === "approved" ? "merge" : "review";
}

export interface ShipInput extends ViewInput {
  /** PRs by workspace ref key; empty while the PR family is in error. */
  prs: ReadonlyMap<string, PrInfo>;
  /** Git state by workspace ref key; empty while the git family is in error. */
  gits: ReadonlyMap<string, GitInfo>;
  health: FeedHealth;
  /** Agent snapshots, for the prompt target. */
  agents: readonly AgentDetail[];
  /** Kind and diff size by workspace ref key; a workspace without an entry has neither yet. */
  fields: ReadonlyMap<string, QueueFields>;
  /** The host's feed has fully loaded since its last subscribe; what a confirm requires. */
  loaded(hostId: string): boolean;
}

function diffStatOf(input: ShipInput, workspace: WorkspaceInfo): DiffStat | null {
  return input.fields.get(workspace.key)?.diffStat ?? null;
}

function bucketOf(input: ShipInput, workspace: WorkspaceInfo): ShipSectionId | null {
  return shipBucket(
    { indicator: workspace.indicator, kind: input.fields.get(workspace.key)?.kind ?? null },
    input.prs.get(workspace.key) ?? null,
    input.health.git ? (input.gits.get(workspace.key) ?? null) : null,
  );
}

/** An agent is working or waiting in the workspace: Landed offers no Archive meanwhile. */
function busy(workspace: WorkspaceInfo): boolean {
  return isWorking(workspace.indicator) || workspace.indicator === "needs_input";
}

/**
 * Landed's Archive at confirm: on a loaded, healthy feed the workspace is still in Landed with
 * no agent working or waiting, and risks no more than the dialog showed.
 */
export function shipArchiveOk(workspaceKey: string, shown: ArchiveRisk, input: ShipInput): boolean {
  if (!feedReady(workspaceKey, input)) return false;
  const workspace = activeWorkspaces(input).find((item) => item.key === workspaceKey);
  return (
    workspace !== undefined &&
    !busy(workspace) &&
    bucketOf(input, workspace) === "landed" &&
    archiveStillOk(workspaceKey, shown, input)
  );
}

export function captureShipHold(workspace: WorkspaceInfo, input: ShipInput): QueueHold | null {
  if (!input.health.pr) return null;
  const section = bucketOf(input, workspace);
  if (section === null) return null;
  return { workspaceKey: workspace.key, mode: "ship", section, activity: lastActivity(workspace) };
}

/** Oldest last activity first, then title A–Z, then key. */
function oldestFirst(
  left: { workspace: WorkspaceInfo; activity: number | null },
  right: { workspace: WorkspaceInfo; activity: number | null },
): number {
  return (
    (left.activity ?? -Infinity) - (right.activity ?? -Infinity) ||
    compareText(titleOf(left.workspace), titleOf(right.workspace)) ||
    left.workspace.key.localeCompare(right.workspace.key)
  );
}

function blockedReasons(pr: PrInfo): string[] {
  const reasons: string[] = [];
  if (pr.ci?.state === "failed")
    reasons.push(pr.failing.length > 0 ? `${checkNames(pr.failing)} failing` : "checks failing");
  if (pr.mergeable === "CONFLICTING") reasons.push("conflicts");
  if (pr.review === "changes_requested") reasons.push("changes requested");
  return reasons;
}

function flightWord(workspace: WorkspaceInfo, pr: PrInfo | null): string {
  if (workspace.indicator === "running") return "agent working";
  if (workspace.indicator === "waiting") return "agent waiting on background work";
  if (workspace.indicator === "needs_input") return "agent waiting on you";
  return pr?.state === "draft" ? "draft" : "checks running";
}

const ANSWER: QueueAction = { id: "answer", label: "Answer", icon: null, kind: "primary" };

/** One `shipSections` pass: the input, and its agents indexed by workspace once. */
interface Context {
  input: ShipInput;
  agentsOf: ReadonlyMap<string, readonly AgentDetail[]>;
}

/** A prompt action to the primary agent, Answer while one waits, or nothing without an agent. */
function promptAction(
  context: Context,
  workspace: WorkspaceInfo,
  label: string,
  kind: "primary" | "default",
  prompt: string,
): QueueAction | null {
  const agent = primaryAgent(context.agentsOf.get(workspace.key) ?? [], workspace.key, "prompt");
  if (needsAnswer(workspace.indicator, agent)) return ANSWER;
  if (agent === null) return null;
  return { id: "prompt", label, icon: "Send", kind, prompt, agentKey: agent.key };
}

function shipRow(context: Context, workspace: WorkspaceInfo, section: ShipSectionId): QueueRow {
  const { input } = context;
  const pr = input.prs.get(workspace.key) ?? null;
  const git = input.health.git ? (input.gits.get(workspace.key) ?? null) : null;
  const name = input.index.projectName.get(workspace.projectKey);
  const project = name === undefined ? null : shortName(name);
  const diffStat = diffStatOf(input, workspace);
  const tail = (parts: LinePart[]): LinePart[] =>
    project === null ? parts : [...parts, SEPARATOR, text(project)];
  let line2: LinePart[];
  let line3: QueueRow["line3"] = null;
  let action: QueueAction | null = null;
  // The row menu's archive warns with this, on every row.
  const risk: ArchiveRisk | null = input.health.git ? archiveRisk(pr, git) : null;
  switch (section) {
    case "merge":
      line2 = [
        ...gates(pr, diffStat),
        ...(pr?.mergeable === "UNKNOWN"
          ? [text("mergeable unknown")]
          : project === null
            ? []
            : [text(project)]),
      ];
      if (pr) action = { id: "openPr", label: "Open PR", icon: "ExternalLink", kind: "primary", url: pr.url };
      break;
    case "review":
      line2 = [...gates(pr, diffStat), ...(project === null ? [] : [text(project)])];
      action = { id: "review", label: "Review", icon: null, kind: "primary" };
      break;
    case "blocked": {
      line2 = [...gates(pr, diffStat), ...(project === null ? [] : [text(project)])];
      const reasons = pr ? blockedReasons(pr) : [];
      if (reasons.length > 0) line3 = { text: reasons.join(" · "), tone: "danger" };
      const prompt = pr ? fixPrompt(pr) : null;
      if (prompt !== null) action = promptAction(context, workspace, "Fix", "primary", prompt);
      break;
    }
    case "nopr": {
      const what = unpushed(git).reasons[0] ?? "nothing unpushed";
      const size = sizeGate(diffStat);
      line2 = tail([text(what, null), ...(size ? [size] : [])]);
      action = promptAction(context, workspace, "Open a PR", "default", OPEN_PR_PROMPT);
      break;
    }
    case "flight":
      line2 = tail([...gates(pr, diffStat), text(flightWord(workspace, pr))]);
      break;
    case "landed": {
      const parts: LinePart[] = pr ? [{ kind: "pr", pr, words: false }, text(pr.state)] : [];
      if (risk) {
        const { reasons, branchDeleted } = risk;
        if (branchDeleted) parts.push(text("remote branch deleted"));
        else if (reasons.length > 0)
          parts.push(
            { kind: "glyph", icon: "TriangleAlert", tone: "warning", text: null, tooltip: "Holds work" },
            text(reasons.join(", ")),
          );
        if (!busy(workspace))
          action = {
            id: "archive",
            label: "Archive",
            icon: null,
            kind: reasons.length > 0 || branchDeleted ? "danger" : "default",
            reasons,
            ...(branchDeleted ? { branchDeleted: true as const } : {}),
          };
      }
      line2 = tail(parts);
      break;
    }
  }
  const tooltip = [lineText(line2), line3?.text ?? null].filter((line) => line).join("\n");
  return { line2, line3, action, tooltip, ...(risk ? { risk } : {}) };
}

/**
 * A row's lines for the section it shows in. A held row that has since left that section takes
 * its action from the section it now belongs to, or has none, so it never offers a stale one.
 */
function heldRow(
  context: Context,
  workspace: WorkspaceInfo,
  section: ShipSectionId,
  current: ShipSectionId | null,
): QueueRow {
  const row = shipRow(context, workspace, section);
  if (current === section) return row;
  const { risk: _held, ...rest } = row;
  if (current === null) return { ...rest, action: null };
  const now = shipRow(context, workspace, current);
  return { ...rest, action: now.action, ...(now.risk ? { risk: now.risk } : {}) };
}

export interface ShipResult {
  sections: SectionNode[];
  /** The PR family is in error: Ship can't sort anything. */
  unavailable: boolean;
}

/**
 * Ship's sections, empty ones left out. While the git family is in error No PR yet is hidden and
 * Landed shows no warning or Archive. Each held workspace (the opened one, the one with an open
 * composer) keeps its section and sort value.
 * Nodes and sections equal to ones in `previous` keep that identity, so unchanged rows don't
 * re-render.
 */
export function shipSections(
  input: ShipInput,
  holds: readonly (QueueHold | null)[],
  previous: ShipResult | null = null,
): ShipResult {
  if (!input.health.pr) return { sections: [], unavailable: true };
  const workspaces = activeWorkspaces(input);
  const byKey = new Map(workspaces.map((workspace) => [workspace.key, workspace]));
  const held = holdsByWorkspace(holds, "ship");
  const context: Context = { input, agentsOf: agentsByWorkspace(input.agents) };
  const buckets = new Map<
    ShipSectionId,
    { workspace: WorkspaceInfo; activity: number | null; current: ShipSectionId | null }[]
  >();
  for (const workspace of workspaces) {
    const hold = held.get(workspace.key);
    const current = bucketOf(input, workspace);
    const id = hold ? (hold.section as ShipSectionId) : current;
    if (id === null || (id === "nopr" && !input.health.git)) continue;
    const list = buckets.get(id) ?? [];
    list.push({ workspace, activity: hold ? hold.activity : lastActivity(workspace), current });
    buckets.set(id, list);
  }
  const reuse = nodeReuser(previous?.sections ?? []);
  const sections: SectionNode[] = [];
  for (const definition of SECTIONS) {
    const list = buckets.get(definition.id);
    if (!list) continue;
    const key = shipSectionKey(definition.id);
    const rows = list.sort(oldestFirst).map(({ workspace, current }) =>
      reuse(
        workspaceRow(workspace, `${key}/${workspace.key}`, {
          detail: flatDetail(input, byKey, workspace, "activity"),
          queue: heldRow(context, workspace, definition.id, current),
        }),
      ),
    );
    const section = sectionNode(key, definition.label, definition.icon, rows, {
      tone: definition.tone,
    });
    sections.push(reuse(section));
  }
  return { sections, unavailable: false };
}

/** "2 to merge · 1 to review · 0 blocked · 3 in flight", counting what's listed. */
export function shipStrip(sections: readonly SectionNode[]): string {
  const count = (id: ShipSectionId) =>
    sections.find((section) => section.key === shipSectionKey(id))?.count ?? 0;
  return `${count("merge")} to merge · ${count("review")} to review · ${count("blocked")} blocked · ${count("flight")} in flight`;
}

/** Ship's extra search text: failing check names, by workspace ref key. */
export function shipSearchText(prs: ReadonlyMap<string, PrInfo>): ReadonlyMap<string, string> {
  const result = new Map<string, string>();
  for (const [key, pr] of prs) if (pr.failing.length > 0) result.set(key, pr.failing.join(" "));
  return result;
}

/** The list's empty state: PR data missing, no search match, or nothing to ship. */
export function shipEmpty(state: { unavailable: boolean; searching: boolean }): {
  title: string;
  body: string | null;
} {
  if (state.unavailable)
    return {
      title: "Pull request status is unavailable",
      body: "Ship needs PR data from Paseo. The other views still work.",
    };
  if (state.searching) return { title: "No matches", body: null };
  return { title: "No pull requests", body: "Nothing open, nothing unpushed." };
}
