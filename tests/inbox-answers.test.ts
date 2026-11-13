import { describe, expect, it } from "vitest";
import {
  type Answers,
  CONFIRM_MS,
  type FeedLookup,
  NO_ANSWERS,
  REVEAL_MS,
  armReveal,
  dropReveal,
  heldWorkspaces,
  leaveInbox,
  nextCheck,
  press,
  rejected,
  resolved,
  settle,
} from "../shared/inbox-answers";
import type { Indicator } from "../shared/status";

const T = 1_000_000;
const ROW = "section:inbox:requests/a/r1";
const ANSWER = { agentKey: "a", requestId: "r1", workspaceKey: "w", index: 1 };

/** A feed listing `requests` ("agent/request") with the workspaces' indicators. */
function feed(requests: string[], indicators: Record<string, Indicator> = {}): FeedLookup {
  return {
    hasRequest: (agentKey, requestId) => requests.includes(`${agentKey}/${requestId}`),
    indicator: (workspaceKey) => indicators[workspaceKey] ?? null,
  };
}

const listed = feed(["a/r1"], { w: "needs_input" });

function pressed(answers: Answers = NO_ANSWERS): Answers {
  const result = press(answers, ROW, ANSWER, listed);
  expect(result.outcome).toBe("call");
  return result.answers;
}

describe("Inbox answers: a press", () => {
  it("records the row as pending with the pressed button and its workspace", () => {
    const answers = pressed();
    expect(answers.rows.get(ROW)).toEqual({ ...ANSWER, doneAt: null });
    expect(heldWorkspaces(answers)).toEqual(new Set(["w"]));
  });

  it("refuses a second press on the same row, pending or done, synchronously", () => {
    const first = pressed();
    const again = press(first, ROW, { ...ANSWER, index: 0 }, listed);
    expect(again.outcome).toBe("busy");
    expect(again.answers).toBe(first);
    const done = resolved(first, ROW, T);
    expect(press(done, ROW, ANSWER, listed).outcome).toBe("busy");
  });

  it("refuses a second press on the same request from another row key", () => {
    const first = pressed();
    expect(press(first, "other-row", ANSWER, listed).outcome).toBe("busy");
  });

  it("makes no call for a request the feed no longer lists: Already answered", () => {
    const result = press(NO_ANSWERS, ROW, ANSWER, feed([], { w: "needs_input" }));
    expect(result.outcome).toBe("gone");
    expect(result.answers).toBe(NO_ANSWERS);
  });

  it("frees the row on a rejection, so the buttons re-enable", () => {
    const answers = rejected(pressed(), ROW);
    expect(answers.rows.has(ROW)).toBe(false);
    expect(press(answers, ROW, ANSWER, listed).outcome).toBe("call");
  });

  it("ignores a resolve or a reject for a row that's gone, as after leaving Inbox", () => {
    expect(resolved(NO_ANSWERS, ROW, T)).toBe(NO_ANSWERS);
    expect(rejected(NO_ANSWERS, ROW)).toBe(NO_ANSWERS);
  });
});

describe("Inbox answers: confirmation", () => {
  it("arms the 15 s timer when the call resolves, not before", () => {
    const pending = pressed();
    expect(nextCheck(pending)).toBeNull();
    const done = resolved(pending, ROW, T);
    expect(done.rows.get(ROW)?.doneAt).toBe(T);
    expect(nextCheck(done)).toBe(T + CONFIRM_MS);
    expect(CONFIRM_MS).toBe(15_000);
  });

  it("keeps a pending row however long its call runs", () => {
    const pending = pressed();
    expect(settle(pending, listed, T + 10 * CONFIRM_MS)).toEqual({ answers: pending, timedOut: [] });
  });

  it("clears the row without a toast once the request is dropped and the workspace moved on", () => {
    const done = resolved(pressed(), ROW, T);
    const result = settle(done, feed([], { w: "running" }), T + 2_000);
    expect(result.timedOut).toEqual([]);
    expect(result.answers.rows.size).toBe(0);
    expect(nextCheck(result.answers)).toBeNull();
  });

  it("clears a row whose workspace is no longer listed once the request is dropped", () => {
    const done = resolved(pressed(), ROW, T);
    expect(settle(done, feed([]), T + 1).answers.rows.size).toBe(0);
  });

  it("keeps the row while the request is listed, then times out at 15 s with the toast", () => {
    const done = resolved(pressed(), ROW, T);
    const early = settle(done, listed, T + CONFIRM_MS - 1);
    expect(early.answers).toBe(done);
    expect(early.timedOut).toEqual([]);
    const late = settle(done, listed, T + CONFIRM_MS);
    expect(late.timedOut).toEqual([ROW]);
    expect(late.answers.rows.size).toBe(0);
    expect(press(late.answers, ROW, ANSWER, listed).outcome).toBe("call");
  });

  it("returns the same state when nothing changes", () => {
    const done = resolved(pressed(), ROW, T);
    expect(settle(done, listed, T + 1).answers).toBe(done);
    expect(settle(NO_ANSWERS, listed, T).answers).toBe(NO_ANSWERS);
  });

  it("clears every row and the reveal on leaving Inbox, so no timer is left", () => {
    const answers = armReveal(resolved(pressed(), ROW, T), "w", T);
    const left = leaveInbox(answers);
    expect(left.rows.size).toBe(0);
    expect(left.reveal).toBeNull();
    expect(nextCheck(left)).toBeNull();
  });
});

describe("Inbox answers: holding the row after the answer", () => {
  it("holds the row while the workspace still shows needs input after the request is dropped", () => {
    const done = resolved(pressed(), ROW, T);
    const result = settle(done, feed([], { w: "needs_input" }), T + 2_000);
    expect(result.answers).toBe(done);
    expect(heldWorkspaces(result.answers)).toEqual(new Set(["w"]));
  });

  it("releases the hold at the 15 s timeout without the toast, as the request is gone", () => {
    const done = resolved(pressed(), ROW, T);
    const result = settle(done, feed([], { w: "needs_input" }), T + CONFIRM_MS);
    expect(result.timedOut).toEqual([]);
    expect(result.answers.rows.size).toBe(0);
    expect(heldWorkspaces(result.answers).size).toBe(0);
  });

  it("holds the workspace of a pending row too", () => {
    expect(heldWorkspaces(pressed())).toEqual(new Set(["w"]));
    expect(heldWorkspaces(NO_ANSWERS).size).toBe(0);
  });
});

describe("Inbox answers: the Answer reveal", () => {
  it("arms the reveal with its workspace and expires it after 10 s", () => {
    const armed = armReveal(NO_ANSWERS, "w", T);
    expect(armed.reveal).toEqual({ workspaceKey: "w", at: T });
    expect(nextCheck(armed)).toBe(T + REVEAL_MS);
    expect(REVEAL_MS).toBe(10_000);
    expect(settle(armed, listed, T + REVEAL_MS - 1).answers).toBe(armed);
    const expired = settle(armed, listed, T + REVEAL_MS).answers;
    expect(expired.reveal).toBeNull();
    expect(nextCheck(expired)).toBeNull();
  });

  it("drops the reveal on a scroll, a typed search or a mode change", () => {
    const armed = armReveal(NO_ANSWERS, "w", T);
    expect(dropReveal(armed).reveal).toBeNull();
    expect(dropReveal(NO_ANSWERS)).toBe(NO_ANSWERS);
  });

  it("re-arms with the later workspace and keeps the answered rows", () => {
    const done = resolved(pressed(), ROW, T);
    const armed = armReveal(armReveal(done, "x", T), "y", T + 5);
    expect(armed.reveal).toEqual({ workspaceKey: "y", at: T + 5 });
    expect(armed.rows).toBe(done.rows);
    expect(nextCheck(armed)).toBe(T + 5 + REVEAL_MS);
  });
});
