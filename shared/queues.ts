import type { ArchiveRisk } from "./git";
import type { QueueMode } from "./layout";
import type { PermissionResponse } from "./permissions";
import type { CiSummary, PrInfo } from "./pr";
import { ciTooltip } from "./pr";
import type { Indicator } from "./status";
import type { DiffStat } from "./tree";

// Row content shared by the queue modes: gates, text parts, the trailing action and the hold.

export type Tone = "success" | "danger" | "warning" | "muted";

/** One piece of a queue row's second line. */
export type LinePart =
  /** The existing PR badge, `#N` and its state word. */
  | { kind: "pr"; pr: PrInfo; words: boolean }
  /** A Lucide glyph with optional tabular text, e.g. CI `1/3`. */
  | { kind: "glyph"; icon: string; tone: Tone; text: string | null; tooltip: string }
  | { kind: "size"; additions: number; deletions: number; tooltip: string }
  | { kind: "text"; text: string; tone: Tone | null }
  | { kind: "separator" };

export type ActionKind = "primary" | "default" | "danger" | "ghost";

export type QueueAction =
  | { id: "openPr"; label: string; icon: string | null; kind: ActionKind; url: string }
  | { id: "review" | "answer"; label: string; icon: string | null; kind: ActionKind }
  | {
      id: "prompt";
      label: string;
      icon: string | null;
      kind: ActionKind;
      /** The composer's starting text. */
      prompt: string;
      agentKey: string;
    }
  | {
      id: "archive";
      label: string;
      icon: string | null;
      kind: ActionKind;
      /** Why archiving loses work; empty when it doesn't. */
      reasons: readonly string[];
      /** A merged PR whose remote branch is gone: its own confirmation. */
      branchDeleted?: true;
    }
  | {
      id: "kill";
      label: string;
      icon: string | null;
      kind: ActionKind;
      /** What Kill stops; never empty. */
      targets: readonly KillTarget[];
    }
  /** Answers a pending permission request; only ever on an explicit press. */
  | {
      id: "respond";
      label: string;
      icon: string | null;
      kind: ActionKind;
      agentKey: string;
      requestId: string;
      response: PermissionResponse;
    }
  /** Opens the agent: plans, open questions, Reply… and Open to answer. Never sends. */
  | { id: "openAgent"; label: string; icon: string | null; kind: ActionKind; agentKey: string }
  /** Catch up's Mark seen: an icon-only ghost button; `label` is its tooltip. */
  | { id: "seen"; label: string; icon: string; kind: ActionKind; iconOnly: true }
  /** Archive run: archives the finished run's members, then the run; the plan is made at press. */
  | { id: "archiveRun"; label: string; icon: string | null; kind: ActionKind; rootKey: string }
  | {
      id: "archiveAll";
      label: string;
      icon: string | null;
      kind: ActionKind;
      /** The rows it archives, in list order; the runner re-checks each. */
      workspaceKeys: readonly string[];
    };

/** A terminal Kill stops: one the terminal list shows (by ref key), or a script's by id. */
export interface KillTarget {
  terminalKey: string | null;
  terminalId: string;
}

export interface QueueRow {
  line2: readonly LinePart[];
  /** A third line, e.g. Blocked's reasons in the danger colour. */
  line3: { text: string; tone: Tone } | null;
  /** A third line of parts, e.g. Holds work's PR badge, state, idle time and project. */
  line3Parts?: readonly LinePart[];
  action: QueueAction | null;
  /** What archiving from the row menu risks, for its confirmation; unset when unknown. */
  risk?: ArchiveRisk;
  /** Lines 2 and 3 as plain text, the row tooltip in Compact. */
  tooltip: string;
  /** Replaces the workspace title on the first line, e.g. a request's title. */
  title?: string;
  /** Replaces the status dot, e.g. a request's kind icon in a status tone. */
  lead?: { icon: string; tone: Indicator };
  /** A small tag before line 2, e.g. `plan`. */
  chip?: string;
  /** A boxed excerpt under line 2, clamped to 2 lines; its full text is the tooltip. */
  excerpt?: { text: string; mono: boolean; tone: Tone | null };
  /** Several actions in a row under the text, instead of one trailing action. */
  actions?: readonly QueueAction[];
  /** Pressing the row opens this agent rather than the workspace. */
  opensAgent?: string;
  /** Keeps its lines in Compact: a request row's text is its content. */
  fixed?: true;
  /** A progress bar under line 2: one segment per status, width by count. */
  bar?: { segments: readonly { indicator: Indicator; count: number }[]; label: string };
  /** The title in medium weight, e.g. a run's header. */
  strong?: true;
  /** Catch up: the user has seen this change; the row renders faded. */
  seen?: true;
  /** Catch up's Gone: a baseline entry no longer open. Struck title, not pressable, no menu. */
  gone?: true;
}

/**
 * A workspace in a queue as it was when the user opened it, or opened a composer on it: it keeps
 * that section and position until another workspace opens, or the composer closes. The mode is
 * part of the hold, so it doesn't carry over.
 */
export interface QueueHold {
  workspaceKey: string;
  mode: QueueMode;
  section: string;
  activity: number | null;
  /** The status it sorted by when held, where a mode sorts by status (Runs). */
  indicator?: Indicator;
}

/**
 * The holds for `mode` by workspace. Holds come from the opened workspace and the open composer;
 * when both hold one workspace, the first listed wins.
 */
export function holdsByWorkspace(
  holds: readonly (QueueHold | null)[],
  mode: QueueMode,
): ReadonlyMap<string, QueueHold> {
  const result = new Map<string, QueueHold>();
  for (const hold of holds)
    if (hold !== null && hold.mode === mode && !result.has(hold.workspaceKey))
      result.set(hold.workspaceKey, hold);
  return result;
}

export const SEPARATOR: LinePart = { kind: "separator" };

export function text(value: string, tone: Tone | null = null): LinePart {
  return { kind: "text", text: value, tone };
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/**
 * The CI gate: passed, failed with `failing/total`, running with `passing/total`. Without counts
 * it shows the glyph alone with the existing fallback tooltip.
 */
export function ciGate(ci: CiSummary, failing: readonly string[]): LinePart {
  const counts = ci.counts;
  const total = counts ? counts.passing + counts.failing + counts.running : 0;
  const known = counts !== null && total > 0;
  switch (ci.state) {
    case "passed":
      return {
        kind: "glyph",
        icon: "CircleCheck",
        tone: "success",
        text: null,
        tooltip: known ? `${plural(total, "check")} passing` : ciTooltip(ci),
      };
    case "failed":
      return {
        kind: "glyph",
        icon: "CircleX",
        tone: "danger",
        text: known ? `${counts.failing}/${total}` : null,
        tooltip: failing.length > 0 ? `Failing: ${failing.join(", ")}` : ciTooltip(ci),
      };
    case "running":
      return {
        kind: "glyph",
        icon: "CircleDashed",
        tone: "warning",
        text: known ? `${counts.passing}/${total}` : null,
        tooltip: known ? `${counts.running} of ${plural(total, "check")} running` : ciTooltip(ci),
      };
  }
}

/** Approved, changes requested, or none yet; open PRs only. */
export function reviewGate(pr: PrInfo): LinePart | null {
  if (pr.state !== "open") return null;
  if (pr.review === "approved")
    return { kind: "glyph", icon: "UserCheck", tone: "success", text: null, tooltip: "Review: approved" };
  if (pr.review === "changes_requested")
    return {
      kind: "glyph",
      icon: "MessageSquare",
      tone: "danger",
      text: null,
      tooltip: "Review: changes requested",
    };
  return { kind: "glyph", icon: "Eye", tone: "muted", text: null, tooltip: "Review: none yet" };
}

export function conflictGate(pr: PrInfo): LinePart | null {
  if (pr.mergeable !== "CONFLICTING") return null;
  return {
    kind: "glyph",
    icon: "TriangleAlert",
    tone: "danger",
    text: null,
    tooltip: pr.baseRef ? `Merge conflicts with ${pr.baseRef}` : "Merge conflicts",
  };
}

export function sizeGate(diffStat: DiffStat | null): LinePart | null {
  if (diffStat === null) return null;
  return {
    kind: "size",
    additions: diffStat.additions,
    deletions: diffStat.deletions,
    tooltip: `${plural(diffStat.additions, "addition")}, ${plural(diffStat.deletions, "deletion")}`,
  };
}

/** PR badge, CI, review, conflicts, size: those that apply, in that order. */
export function gates(pr: PrInfo | null, diffStat: DiffStat | null): LinePart[] {
  const parts: (LinePart | null)[] = pr
    ? [
        { kind: "pr", pr, words: true },
        pr.ci ? ciGate(pr.ci, pr.failing) : null,
        reviewGate(pr),
        conflictGate(pr),
      ]
    : [];
  parts.push(sizeGate(diffStat));
  return parts.filter((part): part is LinePart => part !== null);
}

/** A line as plain text: `#N`, gate tooltips, sizes and words. */
export function lineText(parts: readonly LinePart[]): string {
  return parts
    .map((part) => {
      switch (part.kind) {
        case "pr":
          return `#${part.pr.number}`;
        case "glyph":
          return part.tooltip;
        case "size":
          return `+${part.additions} −${part.deletions}`;
        case "text":
          return part.text;
        case "separator":
          return "·";
      }
    })
    .join(" ");
}
