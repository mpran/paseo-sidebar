import { describe, expect, it } from "vitest";
import {
  decodeAgent,
  decodeAgentDetail,
  decodeAgentTitles,
  decodeQueueFields,
  decodeWorkspace,
  encodeAgent,
  encodeAgentDetail,
  encodeAgentTitle,
  encodeQueueFields,
  encodeWorkspace,
  hasSearchableTitle,
  shownWorkspaces,
} from "../shared/entities";

const ref = (id: string) => ({ key: JSON.stringify(["mac", id]) });

describe("workspace encoding", () => {
  const withIndicator = (indicator: string) =>
    decodeWorkspace(
      ref("w").key,
      encodeWorkspace({
        project: ref("p"),
        name: "w",
        title: null,
        branch: null,
        pinnedAt: null,
        indicator: indicator as "done",
        indicatorLabel: null,
        parentAgent: null,
        archivingAt: null,
        statusEnteredAt: null,
        lastPromptAt: null,
        createdAt: null,
        background: false,
        directory: "/w",
        labels: [],
      }),
    ).indicator;

  it("keeps waiting", () => {
    expect(withIndicator("waiting")).toBe("waiting");
  });

  it("reads a status this version doesn't know as running, never as safe to archive", () => {
    expect(withIndicator("hibernating")).toBe("running");
    expect(withIndicator("toString")).toBe("running");
  });

  it("round-trips the fields the tree reads", () => {
    const snapshot = {
      ref: ref("w1"),
      project: ref("p1"),
      name: "feat-x",
      title: "Feature X",
      branch: "feat/x",
      pinnedAt: "2026-11-12T00:00:00.000Z",
      indicator: "needs_input" as const,
      indicatorLabel: "Needs input",
      parentAgent: ref("a1"),
      archivingAt: null,
      statusEnteredAt: "2026-11-12T10:00:00.000Z",
      lastPromptAt: "2026-11-12T09:30:00.000Z",
      createdAt: "2026-11-01T08:00:00.000Z",
      background: false,
      directory: "/Users/me/.paseo/worktrees/feat-x",
      labels: ["Urgent", "client"],
      kind: "worktree" as const,
      diffStat: { additions: 12, deletions: 3 },
    };
    expect(decodeWorkspace(snapshot.ref.key, encodeWorkspace(snapshot))).toEqual({
      key: ref("w1").key,
      projectKey: ref("p1").key,
      name: "feat-x",
      title: "Feature X",
      branch: "feat/x",
      pinnedAt: "2026-11-12T00:00:00.000Z",
      indicator: "needs_input",
      indicatorLabel: "Needs input",
      parentAgentKey: ref("a1").key,
      archiving: false,
      statusEnteredAt: Date.parse("2026-11-12T10:00:00.000Z"),
      lastPromptAt: Date.parse("2026-11-12T09:30:00.000Z"),
      createdAt: Date.parse("2026-11-01T08:00:00.000Z"),
      background: false,
      directory: "/Users/me/.paseo/worktrees/feat-x",
      labels: ["Urgent", "client"],
    });
  });

  it("keeps nulls, drops unparsable times and marks archiving workspaces", () => {
    const snapshot = {
      ref: ref("w2"),
      project: ref("p1"),
      name: "main",
      title: null,
      branch: null,
      pinnedAt: null,
      indicator: "done" as const,
      indicatorLabel: null,
      parentAgent: null,
      archivingAt: "2026-11-12T00:00:00.000Z",
      statusEnteredAt: null,
      lastPromptAt: null,
      createdAt: "not a date",
      background: true,
      directory: "/Users/me/src/app",
      labels: [],
      kind: "local_checkout" as const,
      diffStat: null,
    };
    expect(decodeWorkspace(snapshot.ref.key, encodeWorkspace(snapshot))).toMatchObject({
      title: null,
      branch: null,
      pinnedAt: null,
      indicatorLabel: null,
      parentAgentKey: null,
      archiving: true,
      statusEnteredAt: null,
      lastPromptAt: null,
      createdAt: null,
      background: true,
      labels: [],
    });
  });

  it("encodes equal snapshots to equal strings so unchanged groups keep identity", () => {
    const make = () => ({
      ref: ref("w3"),
      project: ref("p1"),
      name: "n",
      title: null,
      branch: "b",
      pinnedAt: null,
      indicator: "running" as const,
      indicatorLabel: "Running",
      parentAgent: null,
      archivingAt: null,
      statusEnteredAt: "2026-11-12T10:00:00.000Z",
      lastPromptAt: null,
      createdAt: null,
      background: false,
      directory: "/d",
      labels: ["a"],
      kind: "worktree" as const,
      diffStat: null,
    });
    expect(encodeWorkspace(make())).toBe(encodeWorkspace(make()));
  });
});

describe("shownWorkspaces", () => {
  const ws = (key: string, background: boolean) => ({ key, background });
  const none = new Map<string, string>();

  it("leaves out background workspaces, as Paseo's sidebar does", () => {
    const list = [ws("a", false), ws("b", true), ws("c", false)];
    expect(shownWorkspaces(list, none, false).map((item) => item.key)).toEqual(["a", "c"]);
  });

  it("keeps every workspace while Show background is on", () => {
    const list = [ws("a", false), ws("b", true)];
    expect(shownWorkspaces(list, none, true)).toBe(list);
  });

  it("returns the same list when nothing is hidden, so memoized readers keep identity", () => {
    const list = [ws("a", false), ws("c", false)];
    expect(shownWorkspaces(list, none, false)).toBe(list);
  });

  it("keeps a visible coordinator's background workers, so they stay nested under it", () => {
    const list = [ws("coord", false), ws("worker", true), ws("nested", true)];
    const coordinators = new Map([
      ["worker", "coord"],
      ["nested", "worker"],
    ]);
    expect(shownWorkspaces(list, coordinators, false).map((item) => item.key)).toEqual([
      "coord",
      "worker",
      "nested",
    ]);
  });

  it("keeps a background coordinator that has a visible worker, so the worker isn't flattened", () => {
    const list = [ws("coord", true), ws("helper", true), ws("worker", false)];
    const coordinators = new Map([
      ["helper", "coord"],
      ["worker", "coord"],
    ]);
    expect(shownWorkspaces(list, coordinators, false).map((item) => item.key)).toEqual([
      "coord",
      "helper",
      "worker",
    ]);
  });

  it("hides a coordinator group that is background throughout", () => {
    const list = [ws("coord", true), ws("worker", true), ws("other", false)];
    const coordinators = new Map([["worker", "coord"]]);
    expect(shownWorkspaces(list, coordinators, false).map((item) => item.key)).toEqual(["other"]);
  });
});

describe("queue-only workspace fields", () => {
  const base = {
    ref: ref("w4"),
    project: ref("p1"),
    name: "n",
    title: null,
    branch: "b",
    pinnedAt: null,
    indicator: "done" as const,
    indicatorLabel: null,
    parentAgent: null,
    archivingAt: null,
    statusEnteredAt: null,
    lastPromptAt: null,
    createdAt: null,
    background: false,
    directory: "/d",
    labels: [],
    kind: "worktree" as const,
    diffStat: { additions: 1, deletions: 0 },
  };

  it("leaves kind and diffStat out of the base encoding, so a git refresh doesn't change it", () => {
    const refreshed = { ...base, kind: "checkout" as const, diffStat: { additions: 40, deletions: 9 } };
    expect(encodeWorkspace(refreshed)).toBe(encodeWorkspace(base));
    const decoded = decodeWorkspace(base.ref.key, encodeWorkspace(base));
    expect(decoded).not.toHaveProperty("kind");
    expect(decoded).not.toHaveProperty("diffStat");
  });

  it("carries kind and diffStat in the queue encoding", () => {
    expect(decodeQueueFields(encodeQueueFields(base))).toEqual({
      kind: "worktree",
      diffStat: { additions: 1, deletions: 0 },
    });
    expect(decodeQueueFields(encodeQueueFields({ ...base, kind: "local_checkout", diffStat: null }))).toEqual({
      kind: "local_checkout",
      diffStat: null,
    });
    expect(encodeQueueFields({ ...base, diffStat: { additions: 2, deletions: 0 } })).not.toBe(encodeQueueFields(base));
  });
});

describe("agent encoding", () => {
  it("round-trips the agent's workspace", () => {
    expect(decodeAgent(ref("a1").key, encodeAgent({ workspace: ref("w1") }))).toEqual({
      key: ref("a1").key,
      workspaceKey: ref("w1").key,
    });
  });
});

describe("agent detail encoding", () => {
  const agent = (fields: Record<string, unknown> = {}) => ({
    ref: ref("a1"),
    workspace: ref("w1"),
    status: "running" as const,
    requiresAttention: false,
    attentionReason: null,
    lastActivityAt: "2026-11-12T10:00:00.000Z",
    createdAt: "2026-11-12T09:00:00.000Z",
    currentModeId: "plan",
    background: false,
    title: "Fix rates",
    parentAgent: ref("a0"),
    ...fields,
  });

  it("round-trips the fields the queues read", () => {
    expect(decodeAgentDetail(ref("a1").key, encodeAgentDetail(agent()))).toEqual({
      key: ref("a1").key,
      workspaceKey: ref("w1").key,
      status: "running",
      requiresAttention: false,
      attentionReason: null,
      lastActivityAt: Date.parse("2026-11-12T10:00:00.000Z"),
      createdAt: Date.parse("2026-11-12T09:00:00.000Z"),
      currentModeId: "plan",
      background: false,
      title: "Fix rates",
      parentAgentKey: ref("a0").key,
    });
    expect(decodeAgentDetail(ref("a1").key, encodeAgentDetail(agent({ parentAgent: null }))).parentAgentKey).toBeNull();
  });

  it("keeps attention and drops unparsable times", () => {
    const decoded = decodeAgentDetail(
      ref("a1").key,
      encodeAgentDetail(
        agent({ requiresAttention: true, attentionReason: "permission", lastActivityAt: "x", title: null }),
      ),
    );
    expect(decoded).toMatchObject({
      requiresAttention: true,
      attentionReason: "permission",
      lastActivityAt: null,
      title: null,
    });
  });

  it("encodes equal agents to equal strings", () => {
    expect(encodeAgentDetail(agent())).toBe(encodeAgentDetail(agent()));
    expect(encodeAgentDetail(agent({ status: "idle" }))).not.toBe(encodeAgentDetail(agent()));
  });
});

describe("agent title encoding", () => {
  const titled = (id: string, workspace: string, title: string | null, background = false) => ({
    ref: ref(id),
    workspace: ref(workspace),
    title,
    background,
  });
  const group = (agent: ReturnType<typeof titled>) => ({ title: encodeAgentTitle(agent) });

  it("collects each workspace's agent titles, sorted", () => {
    const groups = [
      group(titled("a1", "w1", "Write tests")),
      group(titled("a2", "w2", "Deploy")),
      group(titled("a3", "w1", "Add search")),
    ];
    expect(decodeAgentTitles(groups)).toEqual(
      new Map([
        [ref("w1").key, ["Add search", "Write tests"]],
        [ref("w2").key, ["Deploy"]],
      ]),
    );
  });

  it("skips groups without a title", () => {
    expect(decodeAgentTitles([{ title: null }])).toEqual(new Map());
  });

  it("searches only titled agents that aren't background helpers", () => {
    expect(hasSearchableTitle(titled("a", "w", "Fix it"))).toBe(true);
    expect(hasSearchableTitle(titled("a", "w", null))).toBe(false);
    expect(hasSearchableTitle(titled("a", "w", "   "))).toBe(false);
    expect(hasSearchableTitle(titled("a", "w", "Helper", true))).toBe(false);
  });
});

describe("shownWorkspaces: cycles", () => {
  it("ends a coordinator chain that loops instead of spinning", () => {
    const list = [
      { key: "a", background: true },
      { key: "b", background: false },
    ];
    const coordinators = new Map([
      ["a", "b"],
      ["b", "a"],
    ]);
    expect(shownWorkspaces(list, coordinators, false).map((item) => item.key)).toContain("b");
  });
});
