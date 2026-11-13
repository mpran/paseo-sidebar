import type { AgentDetail } from "./entities";
import type { PrInfo } from "./pr";
import type { Indicator } from "./status";

// Prompts the queues offer. None is sent on press: each opens the composer with this text.

export const OPEN_PR_PROMPT = "Commit your work, push the branch and open a pull request.";
export const RETRY_PROMPT = "Continue from where you stopped.";
export const STATUS_PROMPT = "Status report: what is done, what is blocked, what is next?";

const NAMES_SHOWN = 5;

/** "a, b, c, d, e and 2 more": de-duplicated, at most five names. */
export function checkNames(names: readonly string[]): string {
  const unique = [...new Set(names)];
  const shown = unique.slice(0, NAMES_SHOWN).join(", ");
  const more = unique.length - NAMES_SHOWN;
  return more > 0 ? `${shown} and ${more} more` : shown;
}

/** What blocks a PR from merging, as the Fix prompt asks the agent to resolve it. */
export function fixParts(pr: PrInfo): string[] {
  const parts: string[] = [];
  if (pr.ci?.state === "failed")
    parts.push(
      pr.failing.length > 0
        ? `CI is failing on ${checkNames(pr.failing)}; fix the failures`
        : "CI is failing; fix the failures",
    );
  if (pr.mergeable === "CONFLICTING")
    parts.push(`rebase on ${pr.baseRef ?? "the base branch"} and resolve the conflicts`);
  if (pr.review === "changes_requested") parts.push("address the requested review changes");
  return parts;
}

/** The Fix prompt, or null when nothing blocks the PR: there is nothing to ask for. */
export function fixPrompt(pr: PrInfo): string | null {
  const parts = fixParts(pr);
  return parts.length === 0 ? null : `PR #${pr.number}: ${parts.join("; ")}. Push when green.`;
}

/** The text of a composer that closed because its row went away (collapsed, filtered out). */
export interface ComposerDraft {
  workspaceKey: string;
  /** The action that opened it, e.g. "Fix". */
  purpose: string;
  text: string;
}

/** The draft to restore when a composer reopens for the same workspace and purpose. */
export function draftFor(
  saved: ComposerDraft | null,
  workspaceKey: string,
  purpose: string,
): string | null {
  return saved !== null && saved.workspaceKey === workspaceKey && saved.purpose === purpose
    ? saved.text
    : null;
}

/** One send from a composer, by the request the daemon fingerprints with its message id. */
export interface SendAttempt {
  messageId: string;
  text: string;
}

/**
 * The attempt for a send. Sending the same text again keeps the message id, so a retry after a
 * lost reply isn't delivered twice; a changed text is a new message, which the daemon would
 * refuse under the old id. Every send steers, so the turn behaviour never changes.
 */
export function nextAttempt(last: SendAttempt | null, text: string, newId: () => string): SendAttempt {
  if (last !== null && last.text === text) return last;
  return { messageId: newId(), text };
}

export function sendFailure(error: string): string {
  return `Couldn’t send: ${error}`;
}

export const PENDING_REQUEST_HINT = "The agent is waiting on a request. Answer it first.";

export type ComposerSend =
  | { kind: "refuse"; message: string }
  | { kind: "send"; options: { messageId: string; activeTurnBehavior: "steer" } };

/**
 * What a composer send does once its agent is refreshed. A send clears pending permissions, and
 * the snapshot doesn't show a non-root agent's request, so the refreshed agent decides. Always
 * `steer`: a working agent gets the text in its turn, an idle one starts a turn.
 * `pendingPermissions` is null when the refresh found no agent.
 */
export function composerSend(
  refreshed: { pendingPermissions: readonly unknown[] | null } | { error: string },
  messageId: string,
): ComposerSend {
  if ("error" in refreshed) return { kind: "refuse", message: sendFailure(refreshed.error) };
  if (refreshed.pendingPermissions === null)
    return { kind: "refuse", message: sendFailure("the agent isn’t available any more") };
  if (refreshed.pendingPermissions.length > 0) return { kind: "refuse", message: PENDING_REQUEST_HINT };
  return { kind: "send", options: { messageId, activeTurnBehavior: "steer" } };
}

export type PromptPurpose = "retry" | "prompt";

function latestFirst(left: number | null, right: number | null): number {
  return (right ?? -Infinity) - (left ?? -Infinity);
}

/** Agents by workspace ref key, so each row looks at its own agents only. */
export function agentsByWorkspace(
  agents: readonly AgentDetail[],
): ReadonlyMap<string, readonly AgentDetail[]> {
  const result = new Map<string, AgentDetail[]>();
  for (const agent of agents) {
    const list = result.get(agent.workspaceKey);
    if (list) list.push(agent);
    else result.set(agent.workspaceKey, [agent]);
  }
  return result;
}

/**
 * The agent a workspace's prompt goes to: a visible, open agent of the workspace. Retry prefers
 * the one that stopped with an error; then one that wants attention; then any. Ties go to the
 * latest activity, then the latest created, then the key.
 */
export function primaryAgent(
  agents: readonly AgentDetail[],
  workspaceKey: string,
  purpose: PromptPurpose,
): AgentDetail | null {
  const candidates = agents
    .filter(
      (agent) =>
        agent.workspaceKey === workspaceKey && !agent.background && agent.status !== "closed",
    )
    .sort(
      (left, right) =>
        latestFirst(left.lastActivityAt, right.lastActivityAt) ||
        latestFirst(left.createdAt, right.createdAt) ||
        (left.key < right.key ? -1 : left.key > right.key ? 1 : 0),
    );
  const rules: ((agent: AgentDetail) => boolean)[] = [
    ...(purpose === "retry"
      ? [
          (agent: AgentDetail) => agent.attentionReason === "error",
          (agent: AgentDetail) => agent.status === "error",
        ]
      : []),
    (agent) => agent.requiresAttention,
    () => true,
  ];
  for (const rule of rules) {
    const found = candidates.find(rule);
    if (found) return found;
  }
  return null;
}

/**
 * The workspace waits on an answer, so it offers Answer instead of a prompt: a send would clear
 * the agent's pending permissions.
 */
export function needsAnswer(indicator: Indicator, agent: AgentDetail | null): boolean {
  if (indicator === "needs_input") return true;
  return agent?.attentionReason === "permission";
}

function named(title: string | null): string | null {
  return title !== null && title.trim() !== "" ? title : null;
}

export function composerTitle(agentTitle: string | null, workspaceName: string): string {
  const title = named(agentTitle);
  return title === null ? `To the agent in ${workspaceName}` : `To “${title}” in ${workspaceName}`;
}

export function sentMessage(agentTitle: string | null, workspaceName: string): string {
  return `Sent to ${named(agentTitle) ?? workspaceName}`;
}
