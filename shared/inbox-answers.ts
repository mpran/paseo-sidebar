import type { Indicator } from "./status";

// Inbox's answers in place and Ship's Answer reveal, as a pure state the view keeps in a ref.
// `respondToPermission` resolves once the message is written; the server's verdict shows only as
// the feed dropping the request. So a resolved answer waits for that, and gives up after
// CONFIRM_MS the way Paseo's own `respondToPermissionAndWait` does.

/** How long a resolved answer waits for the feed to drop its request. */
export const CONFIRM_MS = 15_000;
/** How long Ship's Answer waits for Inbox's rows before giving up on the reveal. */
export const REVEAL_MS = 10_000;

export const CONFIRM_TOAST = "Couldn’t confirm the answer. Try again or open the agent.";

export interface Answer {
  agentKey: string;
  requestId: string;
  /** The request's workspace: its row holds its place until this leaves needs input. */
  workspaceKey: string;
  /** The pressed button, for its spinner. */
  index: number;
  /** When the call resolved; null while it runs. */
  doneAt: number | null;
}

export interface Answers {
  /** Request rows answered from here, by row key. Their buttons stay disabled. */
  rows: ReadonlyMap<string, Answer>;
  /** The workspace Ship's Answer asked Inbox to reveal, and when. */
  reveal: { workspaceKey: string; at: number } | null;
}

export const NO_ANSWERS: Answers = { rows: new Map(), reveal: null };

/** What the feed shows now. */
export interface FeedLookup {
  hasRequest(agentKey: string, requestId: string): boolean;
  /** The workspace's indicator, or null when it isn't listed. */
  indicator(workspaceKey: string): Indicator | null;
}

export type PressOutcome =
  /** Make the call; `answers` has the row pending. */
  | "call"
  /** The row or its request is already being answered: nothing happens. */
  | "busy"
  /** The feed no longer lists the request: no call, "Already answered". */
  | "gone";

/** An explicit press on a request's button. Refuses a second press on the row or its request. */
export function press(
  answers: Answers,
  rowKey: string,
  answer: Omit<Answer, "doneAt">,
  feed: Pick<FeedLookup, "hasRequest">,
): { answers: Answers; outcome: PressOutcome } {
  if (answers.rows.has(rowKey)) return { answers, outcome: "busy" };
  for (const other of answers.rows.values())
    if (other.agentKey === answer.agentKey && other.requestId === answer.requestId)
      return { answers, outcome: "busy" };
  if (!feed.hasRequest(answer.agentKey, answer.requestId)) return { answers, outcome: "gone" };
  const rows = new Map(answers.rows).set(rowKey, { ...answer, doneAt: null });
  return { answers: { ...answers, rows }, outcome: "call" };
}

/** The call resolved: the confirmation timer starts. */
export function resolved(answers: Answers, rowKey: string, now: number): Answers {
  const answer = answers.rows.get(rowKey);
  if (!answer || answer.doneAt !== null) return answers;
  return { ...answers, rows: new Map(answers.rows).set(rowKey, { ...answer, doneAt: now }) };
}

/** The call rejected: the buttons re-enable. */
export function rejected(answers: Answers, rowKey: string): Answers {
  if (!answers.rows.has(rowKey)) return answers;
  const rows = new Map(answers.rows);
  rows.delete(rowKey);
  return { ...answers, rows };
}

/**
 * Clears resolved answers the feed has caught up with, times out the rest after CONFIRM_MS and
 * expires the reveal after REVEAL_MS. `timedOut` lists rows whose request is still listed: they
 * get the toast. A dropped request whose workspace still shows needs input holds its row until
 * the timeout too, silently. Returns `answers` itself when nothing changes.
 */
export function settle(
  answers: Answers,
  feed: FeedLookup,
  now: number,
): { answers: Answers; timedOut: string[] } {
  const timedOut: string[] = [];
  let rows: Map<string, Answer> | null = null;
  for (const [key, answer] of answers.rows) {
    if (answer.doneAt === null) continue;
    const expired = now >= answer.doneAt + CONFIRM_MS;
    const listed = feed.hasRequest(answer.agentKey, answer.requestId);
    const keep = listed
      ? !expired
      : !expired && feed.indicator(answer.workspaceKey) === "needs_input";
    if (keep) continue;
    if (listed) timedOut.push(key);
    rows ??= new Map(answers.rows);
    rows.delete(key);
  }
  const revealGone = answers.reveal !== null && now >= answers.reveal.at + REVEAL_MS;
  if (rows === null && !revealGone) return { answers, timedOut };
  return {
    answers: { rows: rows ?? answers.rows, reveal: revealGone ? null : answers.reveal },
    timedOut,
  };
}

/** When `settle` next has something to do on its own, or null. */
export function nextCheck(answers: Answers): number | null {
  let at: number | null = answers.reveal === null ? null : answers.reveal.at + REVEAL_MS;
  for (const answer of answers.rows.values()) {
    if (answer.doneAt === null) continue;
    const deadline = answer.doneAt + CONFIRM_MS;
    if (at === null || deadline < at) at = deadline;
  }
  return at;
}

/** Workspaces with an answered row: Inbox keeps those rows in place instead of Asked in chat. */
export function heldWorkspaces(answers: Answers): ReadonlySet<string> {
  return new Set([...answers.rows.values()].map((answer) => answer.workspaceKey));
}

/** Ship's Answer: reveal the workspace's request once Inbox has its rows. */
export function armReveal(answers: Answers, workspaceKey: string, now: number): Answers {
  return { ...answers, reveal: { workspaceKey, at: now } };
}

/** The reveal is done, or the user scrolled, searched or changed mode first. */
export function dropReveal(answers: Answers): Answers {
  return answers.reveal === null ? answers : { ...answers, reveal: null };
}

/** Leaving Inbox forgets every answer and the reveal, and with them every timer. */
export function leaveInbox(answers: Answers): Answers {
  return answers.rows.size === 0 && answers.reveal === null ? answers : NO_ANSWERS;
}
