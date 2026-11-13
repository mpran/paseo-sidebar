import { describe, expect, it } from "vitest";
import type { AgentDetail } from "../shared/entities";
import type { PrInfo } from "../shared/pr";
import {
  OPEN_PR_PROMPT,
  RETRY_PROMPT,
  STATUS_PROMPT,
  agentsByWorkspace,
  checkNames,
  composerSend,
  composerTitle,
  fixPrompt,
  draftFor,
  needsAnswer,
  nextAttempt,
  primaryAgent,
  sentMessage,
} from "../shared/prompts";

const pr = (fields: Partial<PrInfo> = {}): PrInfo => ({
  number: 412,
  url: "https://github.com/o/r/pull/412",
  title: "Rates",
  state: "open",
  ci: null,
  review: null,
  mergeable: null,
  baseRef: "main",
  headRef: "feat/rates",
  failing: [],
  ...fields,
});
const failed = { state: "failed" as const, counts: null };

describe("templates", () => {
  it("has the exact fixed prompts", () => {
    expect(OPEN_PR_PROMPT).toBe("Commit your work, push the branch and open a pull request.");
    expect(RETRY_PROMPT).toBe("Continue from where you stopped.");
    expect(STATUS_PROMPT).toBe("Status report: what is done, what is blocked, what is next?");
  });
});

describe("fixPrompt", () => {
  it("names failing checks", () => {
    expect(fixPrompt(pr({ ci: failed, failing: ["lint", "test"] }))).toBe(
      "PR #412: CI is failing on lint, test; fix the failures. Push when green.",
    );
  });

  it("says CI is failing without names", () => {
    expect(fixPrompt(pr({ ci: failed }))).toBe("PR #412: CI is failing; fix the failures. Push when green.");
  });

  it("asks for a rebase on the base branch for conflicts", () => {
    expect(fixPrompt(pr({ mergeable: "CONFLICTING" }))).toBe(
      "PR #412: rebase on main and resolve the conflicts. Push when green.",
    );
    expect(fixPrompt(pr({ mergeable: "CONFLICTING", baseRef: null }))).toBe(
      "PR #412: rebase on the base branch and resolve the conflicts. Push when green.",
    );
  });

  it("asks to address requested changes", () => {
    expect(fixPrompt(pr({ review: "changes_requested" }))).toBe(
      "PR #412: address the requested review changes. Push when green.",
    );
  });

  it("joins all three parts in order", () => {
    expect(
      fixPrompt(
        pr({ ci: failed, failing: ["build"], mergeable: "CONFLICTING", review: "changes_requested" }),
      ),
    ).toBe(
      "PR #412: CI is failing on build; fix the failures; rebase on main and resolve the conflicts; address the requested review changes. Push when green.",
    );
  });

  it("ignores names of checks that aren't failing the PR", () => {
    expect(fixPrompt(pr({ review: "changes_requested", failing: ["stale"] }))).toBe(
      "PR #412: address the requested review changes. Push when green.",
    );
  });
});

describe("fixPrompt without parts", () => {
  it("is null when nothing blocks the PR", () => {
    expect(fixPrompt(pr())).toBeNull();
    expect(fixPrompt(pr({ ci: { state: "passed", counts: null }, review: "approved" }))).toBeNull();
  });
});

describe("checkNames", () => {
  it("lists up to five names, then how many more", () => {
    expect(checkNames(["a", "b", "c", "d", "e"])).toBe("a, b, c, d, e");
    expect(checkNames(["a", "b", "c", "d", "e", "f", "g"])).toBe("a, b, c, d, e and 2 more");
  });

  it("drops repeats", () => {
    expect(checkNames(["a", "b", "a"])).toBe("a, b");
  });
});

const agent = (id: string, fields: Partial<AgentDetail> = {}): AgentDetail => ({
  key: JSON.stringify(["mac", id]),
  workspaceKey: JSON.stringify(["mac", "w1"]),
  status: "idle",
  requiresAttention: false,
  attentionReason: null,
  lastActivityAt: 100,
  createdAt: 10,
  currentModeId: null,
  background: false,
  parentAgentKey: null,
  title: id,
  ...fields,
});
const W1 = JSON.stringify(["mac", "w1"]);
const pick = (agents: AgentDetail[], purpose: "retry" | "prompt" = "prompt") =>
  primaryAgent(agents, W1, purpose)?.title ?? null;

describe("agentsByWorkspace", () => {
  it("groups agents by workspace in their order", () => {
    const w2 = JSON.stringify(["mac", "w2"]);
    const agents = [agent("a"), agent("b", { workspaceKey: w2 }), agent("c")];
    const index = agentsByWorkspace(agents);
    expect(index.get(W1)?.map((item) => item.title)).toEqual(["a", "c"]);
    expect(index.get(w2)?.map((item) => item.title)).toEqual(["b"]);
  });
});

describe("primaryAgent", () => {
  it("is null without a candidate", () => {
    expect(pick([])).toBeNull();
    expect(pick([agent("bg", { background: true }), agent("gone", { status: "closed" })])).toBeNull();
    expect(pick([agent("other", { workspaceKey: JSON.stringify(["mac", "w2"]) })])).toBeNull();
  });

  it("prefers, for Retry, the agent whose attention is an error, then one in error", () => {
    const agents = [
      agent("attn", { requiresAttention: true, attentionReason: "finished", lastActivityAt: 900 }),
      agent("status", { status: "error", lastActivityAt: 800 }),
      agent("reason", { requiresAttention: true, attentionReason: "error", lastActivityAt: 100 }),
    ];
    expect(pick(agents, "retry")).toBe("reason");
    expect(pick(agents.slice(0, 2), "retry")).toBe("status");
    expect(pick(agents.slice(0, 1), "retry")).toBe("attn");
  });

  it("prefers an agent that requires attention, else any", () => {
    expect(pick([agent("a", { lastActivityAt: 900 }), agent("b", { requiresAttention: true })])).toBe("b");
    expect(pick([agent("a", { status: "error", lastActivityAt: 900 }), agent("b")])).toBe("a");
  });

  it("breaks ties by latest activity, then latest creation, then key", () => {
    expect(pick([agent("a", { lastActivityAt: 1 }), agent("b", { lastActivityAt: 2 })])).toBe("b");
    expect(pick([agent("a", { createdAt: 5 }), agent("b", { createdAt: 4 })])).toBe("a");
    expect(pick([agent("b"), agent("a")])).toBe("a");
    expect(pick([agent("a", { lastActivityAt: null }), agent("b", { lastActivityAt: 0 })])).toBe("b");
  });
});

describe("needsAnswer", () => {
  it("is true while the workspace needs input or the agent waits on a permission", () => {
    expect(needsAnswer("needs_input", null)).toBe(true);
    expect(needsAnswer("failed", agent("a", { requiresAttention: true, attentionReason: "permission" }))).toBe(
      true,
    );
    expect(needsAnswer("failed", agent("a", { requiresAttention: true, attentionReason: "error" }))).toBe(false);
    expect(needsAnswer("done", null)).toBe(false);
  });

  it("is true for a permission wait without requiresAttention, as Paseo buckets it", () => {
    expect(needsAnswer("done", agent("a", { requiresAttention: false, attentionReason: "permission" }))).toBe(true);
  });
});

describe("draftFor", () => {
  const saved = { workspaceKey: W1, purpose: "Fix", text: "PR #412: fix lint first" };

  it("restores the draft for the same workspace and purpose", () => {
    expect(draftFor(saved, W1, "Fix")).toBe("PR #412: fix lint first");
  });

  it("has nothing for another workspace or purpose, or without a draft", () => {
    expect(draftFor(saved, JSON.stringify(["mac", "w2"]), "Fix")).toBeNull();
    expect(draftFor(saved, W1, "Open a PR")).toBeNull();
    expect(draftFor(null, W1, "Fix")).toBeNull();
  });
});

describe("nextAttempt", () => {
  let count = 0;
  const id = () => `m${++count}`;

  it("takes a new message id for the first send", () => {
    count = 0;
    expect(nextAttempt(null, "Fix it", id)).toEqual({ messageId: "m1", text: "Fix it" });
  });

  it("keeps the message id when the same text is sent again, so the daemon sends it once", () => {
    count = 0;
    const first = nextAttempt(null, "Fix it", id);
    expect(nextAttempt(first, "Fix it", id)).toBe(first);
  });

  it("takes a new id once the text changes", () => {
    count = 0;
    const first = nextAttempt(null, "Fix it", id);
    expect(nextAttempt(first, "Fix it now", id).messageId).toBe("m2");
  });
});

describe("composerSend", () => {
  it("always steers, so a working agent gets it in its turn and an idle one starts a turn", () => {
    expect(composerSend({ pendingPermissions: [] }, "m1")).toEqual({
      kind: "send",
      options: { messageId: "m1", activeTurnBehavior: "steer" },
    });
  });

  it("refuses while the refreshed agent waits on a request: a send would clear it", () => {
    expect(composerSend({ pendingPermissions: [{ id: "p1" }] }, "m1")).toEqual({
      kind: "refuse",
      message: "The agent is waiting on a request. Answer it first.",
    });
  });

  it("refuses when the refresh fails or finds no agent, and says why", () => {
    expect(composerSend({ error: "connection lost" }, "m1")).toEqual({
      kind: "refuse",
      message: "Couldn’t send: connection lost",
    });
    expect(composerSend({ pendingPermissions: null }, "m1")).toEqual({
      kind: "refuse",
      message: "Couldn’t send: the agent isn’t available any more",
    });
  });
});

describe("composer text", () => {
  it("names the agent and workspace", () => {
    expect(composerTitle("Fix rates", "Carrier import")).toBe("To “Fix rates” in Carrier import");
    expect(composerTitle(null, "Carrier import")).toBe("To the agent in Carrier import");
    expect(composerTitle("  ", "Carrier import")).toBe("To the agent in Carrier import");
  });

  it("confirms a send with the agent or workspace name", () => {
    expect(sentMessage("Fix rates", "Carrier import")).toBe("Sent to Fix rates");
    expect(sentMessage(null, "Carrier import")).toBe("Sent to Carrier import");
  });
});
