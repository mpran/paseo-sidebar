import { describe, expect, it } from "vitest";
import type { AgentDetail, QueueFields } from "../shared/entities";
import type { GitInfo } from "../shared/git";
import type { FeedHealth, PrInfo } from "../shared/pr";
import { ciGate, conflictGate, lineText, reviewGate, sizeGate } from "../shared/queues";
import {
  type ShipInput,
  captureShipHold,
  shipArchiveOk,
  shipEmpty,
  shipBucket,
  shipSearchText,
  shipSections,
  shipStrip,
} from "../shared/ship";
import type { WorkspaceInfo } from "../shared/tree";
import { type SectionNode, searchSections } from "../shared/views";
import { HOUR, MIDNIGHT, input, key, ws as baseWs } from "./fixtures";

/** A workspace with the queue-only fields Ship reads from its own query. */
type ShipWs = WorkspaceInfo & QueueFields;

const ws = (
  id: string,
  project: string,
  { kind = "worktree", diffStat = null, ...options }: Partial<Omit<ShipWs, "key" | "projectKey">> = {},
): ShipWs => ({ ...baseWs(id, project, options), kind, diffStat });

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
const git = (dirty: boolean | null, ahead: number | null, aheadOfBase: number | null = null): GitInfo => ({
  runtime: { dirty, ahead, aheadOfBase, branch: "feat/rates" },
  scripts: [],
});
const clean = git(false, 0);
const ci = (state: "passed" | "failed" | "running", passing = 0, failing = 0, running = 0) => ({
  state,
  counts: { passing, failing, running },
});

describe("shipBucket", () => {
  const done = ws("w", "brain");
  const bucket = (workspace: ShipWs, info: PrInfo | null, gitInfo: GitInfo | null = clean) =>
    shipBucket(workspace, info, gitInfo);

  it("lands merged and closed PRs", () => {
    expect(bucket(done, pr({ state: "merged" }))).toBe("landed");
    expect(bucket(done, pr({ state: "closed" }))).toBe("landed");
  });

  it("puts working agents, drafts and running checks in flight", () => {
    expect(bucket({ ...done, indicator: "running" }, pr())).toBe("flight");
    expect(bucket({ ...done, indicator: "waiting" }, pr({ review: "approved" }))).toBe("flight");
    expect(bucket(done, pr({ state: "draft" }))).toBe("flight");
    expect(bucket(done, pr({ ci: ci("running", 1, 0, 2) }))).toBe("flight");
  });

  it("blocks on failing CI, conflicts or requested changes", () => {
    expect(bucket(done, pr({ ci: ci("failed", 1, 1) }))).toBe("blocked");
    expect(bucket(done, pr({ mergeable: "CONFLICTING" }))).toBe("blocked");
    expect(bucket(done, pr({ review: "changes_requested" }))).toBe("blocked");
  });

  it("is ready to merge when approved, else needs review", () => {
    expect(bucket(done, pr({ review: "approved" }))).toBe("merge");
    expect(bucket(done, pr())).toBe("review");
    expect(bucket(done, pr({ review: "pending" }))).toBe("review");
  });

  it("takes the first matching rule", () => {
    expect(bucket(done, pr({ state: "merged", ci: ci("failed", 0, 1) }))).toBe("landed");
    expect(bucket(done, pr({ state: "draft", review: "approved" }))).toBe("flight");
    expect(bucket({ ...done, indicator: "running" }, pr({ mergeable: "CONFLICTING" }))).toBe("flight");
    // Checks still running on a failed workspace don't count as in flight.
    expect(bucket({ ...done, indicator: "failed" }, pr({ ci: ci("running", 0, 0, 1) }))).toBe("review");
    expect(bucket({ ...done, indicator: "failed" }, pr({ ci: ci("running"), mergeable: "CONFLICTING" }))).toBe(
      "blocked",
    );
  });

  it("lists unpushed work without a PR on a finished worktree", () => {
    expect(bucket(done, null, git(true, 0))).toBe("nopr");
    expect(bucket({ ...done, indicator: "attention" }, null, git(false, 2))).toBe("nopr");
  });

  it("lists a never-pushed branch by its commits ahead of the base", () => {
    expect(bucket(done, null, git(false, null, 2))).toBe("nopr");
    expect(bucket(done, null, git(false, null, 0))).toBeNull();
  });

  it("leaves out everything else without a PR", () => {
    expect(bucket(done, null, clean)).toBeNull();
    expect(bucket({ ...done, indicator: "running" }, null, git(true, 0))).toBeNull();
    expect(bucket({ ...done, indicator: "needs_input" }, null, git(true, 0))).toBeNull();
    expect(bucket({ ...done, kind: "local_checkout" }, null, git(true, 3))).toBeNull();
    // Kind comes from the queue query; until it's there the workspace isn't known to be a worktree.
    expect(shipBucket({ indicator: "done", kind: null }, null, git(true, 3))).toBeNull();
    expect(bucket(done, null, git(null, null))).toBeNull();
    expect(bucket(done, null, { runtime: null, scripts: [] })).toBeNull();
    expect(bucket(done, null, null)).toBeNull();
  });
});

describe("gates", () => {
  it("shows CI with counts and tooltips", () => {
    expect(ciGate(ci("passed", 3), [])).toMatchObject({ icon: "CircleCheck", tone: "success", text: null, tooltip: "3 checks passing" });
    expect(ciGate(ci("failed", 2, 1), ["lint"])).toMatchObject({
      icon: "CircleX",
      tone: "danger",
      text: "1/3",
      tooltip: "Failing: lint",
    });
    expect(ciGate(ci("running", 1, 0, 2), [])).toMatchObject({
      icon: "CircleDashed",
      tone: "warning",
      text: "1/3",
      tooltip: "2 of 3 checks running",
    });
  });

  it("falls back to the existing text without counts", () => {
    const summary = (state: "passed" | "failed" | "running") => ({ state, counts: null });
    expect(ciGate(summary("passed"), [])).toMatchObject({ text: null, tooltip: "Checks passing" });
    expect(ciGate(summary("failed"), [])).toMatchObject({ text: null, tooltip: "Checks failing" });
    expect(ciGate(summary("running"), [])).toMatchObject({ text: null, tooltip: "Checks running" });
  });

  it("shows review only on open PRs", () => {
    expect(reviewGate(pr({ review: "approved" }))).toMatchObject({ icon: "UserCheck", tooltip: "Review: approved" });
    expect(reviewGate(pr({ review: "changes_requested" }))).toMatchObject({
      icon: "MessageSquare",
      tone: "danger",
      tooltip: "Review: changes requested",
    });
    expect(reviewGate(pr())).toMatchObject({ icon: "Eye", tone: "muted", tooltip: "Review: none yet" });
    expect(reviewGate(pr({ state: "draft" }))).toBeNull();
  });

  it("shows conflicts with the base branch", () => {
    expect(conflictGate(pr({ mergeable: "CONFLICTING" }))).toMatchObject({
      icon: "TriangleAlert",
      tone: "danger",
      tooltip: "Merge conflicts with main",
    });
    expect(conflictGate(pr({ mergeable: "CONFLICTING", baseRef: null }))).toMatchObject({ tooltip: "Merge conflicts" });
    expect(conflictGate(pr({ mergeable: "MERGEABLE" }))).toBeNull();
  });

  it("shows the diff size", () => {
    expect(sizeGate({ additions: 12, deletions: 1 })).toEqual({
      kind: "size",
      additions: 12,
      deletions: 1,
      tooltip: "12 additions, 1 deletion",
    });
    expect(sizeGate(null)).toBeNull();
  });
});

// ------------------------------------------------------------------ sections

const healthy: FeedHealth = { pr: true, git: true };

function shipInput(
  workspaces: ShipWs[],
  data: { prs?: Record<string, PrInfo>; gits?: Record<string, GitInfo> } = {},
  options: { health?: FeedHealth; agents?: AgentDetail[]; loaded?: (hostId: string) => boolean } = {},
): ShipInput {
  const base = input(workspaces);
  const gits = new Map(workspaces.map((workspace) => [workspace.key, clean]));
  for (const [id, info] of Object.entries(data.gits ?? {})) gits.set(key(id), info);
  return {
    ...base,
    prs: new Map(Object.entries(data.prs ?? {}).map(([id, info]) => [key(id), info])),
    gits,
    health: options.health ?? healthy,
    agents: options.agents ?? [],
    fields: new Map(
      workspaces.map((workspace) => [workspace.key, { kind: workspace.kind, diffStat: workspace.diffStat }]),
    ),
    loaded: options.loaded ?? (() => true),
  };
}

const ids = (sections: readonly SectionNode[]) => sections.map((section) => section.key);
const titles = (section: SectionNode | undefined) => section?.children.map((row) => row.title) ?? [];
const find = (sections: readonly SectionNode[], id: string) =>
  sections.find((section) => section.key === `section:ship:${id}`);
const row = (sections: readonly SectionNode[], id: string, index = 0) => {
  const found = find(sections, id)?.children[index];
  if (!found?.queue) throw new Error(`no queue row ${id}[${index}]`);
  return found.queue;
};

const agent = (id: string, workspace: string, fields: Partial<AgentDetail> = {}): AgentDetail => ({
  key: key(id),
  workspaceKey: key(workspace),
  status: "idle",
  requiresAttention: false,
  attentionReason: null,
  lastActivityAt: 1,
  createdAt: 1,
  currentModeId: null,
  background: false,
  parentAgentKey: null,
  title: `Agent ${id}`,
  ...fields,
});

describe("shipSections", () => {
  const at = (hours: number) => ({ statusEnteredAt: MIDNIGHT + hours * HOUR });

  it("orders sections Ready, Review, Blocked, No PR yet, In flight, Landed and hides empty ones", () => {
    const workspaces = [
      ws("land", "brain", { title: "Land" }),
      ws("fly", "brain", { title: "Fly", indicator: "running" }),
      ws("nopr", "brain", { title: "Nopr" }),
      ws("block", "brain", { title: "Block" }),
      ws("rev", "brain", { title: "Rev" }),
      ws("merge", "brain", { title: "Merge" }),
      ws("plain", "brain", { title: "Plain" }),
    ];
    const { sections, unavailable } = shipSections(
      shipInput(workspaces, {
        prs: {
          land: pr({ state: "merged" }),
          fly: pr(),
          block: pr({ review: "changes_requested" }),
          rev: pr(),
          merge: pr({ review: "approved" }),
        },
        gits: { nopr: git(true, 0) },
      }),
      [],
    );
    expect(unavailable).toBe(false);
    expect(ids(sections)).toEqual([
      "section:ship:merge",
      "section:ship:review",
      "section:ship:blocked",
      "section:ship:nopr",
      "section:ship:flight",
      "section:ship:landed",
    ]);
    expect(sections.map((section) => [section.label, section.icon, section.tone])).toEqual([
      ["Ready to merge", "GitMerge", "attention"],
      ["Needs your review", "Eye", "attention"],
      ["Blocked", "CircleX", "failed"],
      ["No PR yet", "GitBranch", null],
      ["In flight", "CircleDashed", "running"],
      ["Landed", "Archive", null],
    ]);
    expect(shipSections(shipInput([ws("plain", "brain")]), []).sections).toEqual([]);
  });

  it("sorts rows oldest last activity first, then title, then key", () => {
    const workspaces = [
      ws("c", "brain", { title: "C", ...at(3) }),
      ws("b2", "brain", { title: "B", ...at(1) }),
      ws("a", "brain", { title: "A", ...at(1) }),
      ws("b1", "brain", { title: "B", ...at(1) }),
    ];
    const prs = Object.fromEntries(workspaces.map((workspace) => [workspace.name, pr()]));
    const { sections } = shipSections(shipInput(workspaces, { prs }), []);
    expect(find(sections, "review")?.children.map((node) => node.workspaceKey)).toEqual([
      key("a"),
      key("b1"),
      key("b2"),
      key("c"),
    ]);
  });

  it("leaves archiving workspaces out", () => {
    const { sections } = shipSections(
      shipInput([ws("a", "brain", { archiving: true })], { prs: { a: pr() } }),
      [],
    );
    expect(sections).toEqual([]);
  });

  it("reports the PR family in error as unavailable, with no sections", () => {
    const result = shipSections(
      shipInput([ws("a", "brain")], { gits: { a: git(true, 0) } }, { health: { pr: false, git: true } }),
      [],
    );
    expect(result).toMatchObject({ unavailable: true, sections: [] });
  });

  it("hides No PR yet, the Landed warning and Archive while the git family is in error", () => {
    const workspaces = [ws("a", "brain"), ws("b", "brain")];
    const { sections } = shipSections(
      shipInput(
        workspaces,
        { prs: { b: pr({ state: "merged" }) }, gits: { a: git(true, 0), b: git(true, 0) } },
        { health: { pr: true, git: false } },
      ),
      [],
    );
    expect(ids(sections)).toEqual(["section:ship:landed"]);
    expect(row(sections, "landed").action).toBeNull();
    expect(lineText(row(sections, "landed").line2)).not.toContain("uncommitted");
  });

  it("keeps the held row in its section and position", () => {
    const workspaces = [
      ws("a", "brain", { title: "A", ...at(1) }),
      ws("b", "brain", { title: "B", ...at(2) }),
      ws("c", "brain", { title: "C", ...at(3) }),
    ];
    const prs = { a: pr(), b: pr(), c: pr() };
    const before = shipInput(workspaces, { prs });
    const hold = captureShipHold(workspaces[1]!, before);
    expect(hold).toEqual({ workspaceKey: key("b"), mode: "ship", section: "review", activity: MIDNIGHT + 2 * HOUR });
    // Opening B reads it and its agent picks up the review: it would move to In flight, last.
    const after = workspaces.map((workspace) =>
      workspace.key === key("b") ? { ...workspace, indicator: "running" as const, ...at(9) } : workspace,
    );
    const { sections } = shipSections(shipInput(after, { prs }), [hold]);
    expect(titles(find(sections, "review"))).toEqual(["A", "B", "C"]);
    expect(find(sections, "flight")).toBeUndefined();
    expect(find(sections, "review")?.children[1]?.indicator).toBe("running");
    const released = shipSections(shipInput(after, { prs }), []).sections;
    expect(titles(find(released, "flight"))).toEqual(["B"]);
  });

  it("a held Blocked row whose CI went green offers its current action, not Fix", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const agents = [agent("a1", "a")];
    const blocked = shipInput(workspaces, { prs: { a: pr({ ci: ci("failed", 0, 1), failing: ["lint"] }) } }, { agents });
    const hold = captureShipHold(workspaces[0]!, blocked);
    expect(hold?.section).toBe("blocked");
    const green = shipInput(workspaces, { prs: { a: pr({ ci: ci("passed", 1) }) } }, { agents });
    const { sections } = shipSections(green, [hold]);
    expect(titles(find(sections, "blocked"))).toEqual(["A"]);
    const queue = row(sections, "blocked");
    expect(queue.action).toEqual({ id: "review", label: "Review", icon: null, kind: "primary" });
    expect(queue.line3).toBeNull();
  });

  it("a held Blocked row that nothing blocks and no bucket lists has no action", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const agents = [agent("a1", "a")];
    const blocked = shipInput(workspaces, { prs: { a: pr({ review: "changes_requested" }) } }, { agents });
    const hold = captureShipHold(workspaces[0]!, blocked);
    const gone = shipSections(shipInput(workspaces, {}, { agents }), [hold]).sections;
    expect(row(gone, "blocked").action).toBeNull();
  });

  it("a held No PR yet row that now has a PR doesn't offer Open a PR", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const agents = [agent("a1", "a")];
    const unpushedWork = shipInput(workspaces, { gits: { a: git(false, null, 2) } }, { agents });
    const hold = captureShipHold(workspaces[0]!, unpushedWork);
    expect(hold?.section).toBe("nopr");
    const opened = shipInput(workspaces, { prs: { a: pr() }, gits: { a: clean } }, { agents });
    const { sections } = shipSections(opened, [hold]);
    expect(titles(find(sections, "nopr"))).toEqual(["A"]);
    expect(row(sections, "nopr").action).toEqual({ id: "review", label: "Review", icon: null, kind: "primary" });
    const pushed = shipSections(shipInput(workspaces, { gits: { a: clean } }, { agents }), [hold]).sections;
    expect(row(pushed, "nopr").action).toBeNull();
  });

  it("holds an open composer's workspace next to the opened one, each in its section and place", () => {
    const workspaces = [
      ws("a", "brain", { title: "A", ...at(1) }),
      ws("b", "brain", { title: "B", ...at(2) }),
      ws("c", "brain", { title: "C", ...at(3) }),
    ];
    const agents = [agent("a1", "a"), agent("c1", "c")];
    const prs = { a: pr({ review: "changes_requested" }), b: pr(), c: pr({ review: "changes_requested" }) };
    const before = shipInput(workspaces, { prs }, { agents });
    const opened = captureShipHold(workspaces[1]!, before);
    const composing = captureShipHold(workspaces[2]!, before);
    expect(composing?.section).toBe("blocked");
    // C's agent starts on the fix and B gets approved: both would move.
    const after = shipInput(
      workspaces.map((workspace) =>
        workspace.key === key("c") ? { ...workspace, indicator: "running" as const, ...at(9) } : workspace,
      ),
      { prs: { ...prs, b: pr({ review: "approved" }) } },
      { agents },
    );
    const { sections } = shipSections(after, [opened, composing]);
    expect(titles(find(sections, "blocked"))).toEqual(["A", "C"]);
    expect(titles(find(sections, "review"))).toEqual(["B"]);
    expect(find(sections, "flight")).toBeUndefined();
    expect(find(sections, "merge")).toBeUndefined();
  });

  it("lets the first hold win when two hold the same workspace", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const first = { workspaceKey: key("a"), mode: "ship" as const, section: "review", activity: 0 };
    const second = { workspaceKey: key("a"), mode: "ship" as const, section: "blocked", activity: 0 };
    const { sections } = shipSections(shipInput(workspaces, { prs: { a: pr() } }), [first, second, null]);
    expect(ids(sections)).toEqual(["section:ship:review"]);
  });

  it("ignores a hold from another mode or for a workspace that's gone", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const prs = { a: pr({ review: "approved" }) };
    const other = { workspaceKey: key("a"), mode: "cleanup" as const, section: "review", activity: 0 };
    expect(titles(find(shipSections(shipInput(workspaces, { prs }), [other]).sections, "merge"))).toEqual(["A"]);
    const gone = { workspaceKey: key("x"), mode: "ship" as const, section: "review", activity: 0 };
    expect(find(shipSections(shipInput(workspaces, { prs }), [gone]).sections, "review")).toBeUndefined();
  });

  it("captures no hold for an unlisted workspace", () => {
    expect(captureShipHold(ws("a", "brain"), shipInput([ws("a", "brain")]))).toBeNull();
  });

  it("gives each row the project context and last activity", () => {
    const { sections } = shipSections(
      shipInput([ws("a", "docksnap", { ...at(2) })], { prs: { a: pr() } }),
      [],
    );
    expect(find(sections, "review")?.children[0]?.detail).toMatchObject({
      context: "Fivetro › WarehouseNow › docksnap",
      inline: "docksnap",
      since: MIDNIGHT + 2 * HOUR,
      sinceKind: "activity",
    });
  });
});

describe("Ship rows", () => {
  const one = (
    workspace: ShipWs,
    info: PrInfo | null,
    options: { git?: GitInfo; agents?: AgentDetail[]; health?: FeedHealth } = {},
  ) => {
    const { sections } = shipSections(
      shipInput(
        [workspace],
        { prs: info ? { [workspace.name]: info } : {}, gits: { [workspace.name]: options.git ?? clean } },
        { agents: options.agents, health: options.health },
      ),
      [],
    );
    const node = sections[0]?.children[0];
    if (!node?.queue) throw new Error("no row");
    return node.queue;
  };
  const done = ws("w", "docksnap", { diffStat: { additions: 12, deletions: 3 } });

  it("Ready to merge: gates, then the project; Open PR", () => {
    const queue = one(done, pr({ review: "approved", ci: ci("passed", 3) }));
    expect(queue.line2.map((part) => part.kind)).toEqual(["pr", "glyph", "glyph", "size", "text"]);
    expect(lineText(queue.line2)).toBe("#412 3 checks passing Review: approved +12 −3 docksnap");
    expect(queue.action).toEqual({
      id: "openPr",
      label: "Open PR",
      icon: "ExternalLink",
      kind: "primary",
      url: "https://github.com/o/r/pull/412",
    });
  });

  it("Ready to merge says mergeable unknown instead of the project", () => {
    const queue = one(done, pr({ review: "approved", mergeable: "UNKNOWN" }));
    expect(queue.line2.at(-1)).toEqual({ kind: "text", text: "mergeable unknown", tone: null });
  });

  it("Needs your review: Review opens the workspace", () => {
    expect(one(done, pr()).action).toEqual({ id: "review", label: "Review", icon: null, kind: "primary" });
  });

  it("Blocked: reasons on line 3 and a Fix prompt to the primary agent", () => {
    const queue = one(
      done,
      pr({ ci: ci("failed", 1, 2), failing: ["lint", "test"], mergeable: "CONFLICTING", review: "changes_requested" }),
      { agents: [agent("a1", "w")] },
    );
    expect(queue.line3).toEqual({ text: "lint, test failing · conflicts · changes requested", tone: "danger" });
    expect(queue.action).toEqual({
      id: "prompt",
      label: "Fix",
      icon: "Send",
      kind: "primary",
      agentKey: key("a1"),
      prompt:
        "PR #412: CI is failing on lint, test; fix the failures; rebase on main and resolve the conflicts; address the requested review changes. Push when green.",
    });
    expect(queue.tooltip).toContain("lint, test failing · conflicts · changes requested");
  });

  it("Blocked says checks failing without names, and hides Fix without an agent", () => {
    const queue = one(done, pr({ ci: { state: "failed", counts: null } }));
    expect(queue.line3?.text).toBe("checks failing");
    expect(queue.action).toBeNull();
  });

  it("offers Answer instead of a prompt while the workspace needs input or a permission waits", () => {
    const asked = { ...done, indicator: "needs_input" as const };
    expect(one(asked, pr({ review: "changes_requested" })).action).toEqual({
      id: "answer",
      label: "Answer",
      icon: null,
      kind: "primary",
    });
    const waiting = agent("a1", "w", { requiresAttention: true, attentionReason: "permission" });
    expect(one(done, pr({ review: "changes_requested" }), { agents: [waiting] }).action?.id).toBe("answer");
  });

  it("No PR yet: what's unpushed, the size, the project; Open a PR prompt", () => {
    const queue = one(done, null, { git: git(true, 2), agents: [agent("a1", "w")] });
    expect(lineText(queue.line2)).toBe("uncommitted changes +12 −3 · docksnap");
    expect(queue.action).toEqual({
      id: "prompt",
      label: "Open a PR",
      icon: "Send",
      kind: "default",
      agentKey: key("a1"),
      prompt: "Commit your work, push the branch and open a pull request.",
    });
    expect(lineText(one(ws("w", "docksnap"), null, { git: git(false, 1) }).line2)).toBe(
      "1 commit not pushed · docksnap",
    );
    expect(lineText(one(ws("w", "docksnap"), null, { git: git(false, 3) }).line2)).toBe(
      "3 commits not pushed · docksnap",
    );
  });

  it("No PR yet counts a never-pushed branch's commits", () => {
    expect(lineText(one(ws("w", "docksnap"), null, { git: git(false, null, 2) }).line2)).toBe(
      "2 commits not pushed · docksnap",
    );
  });

  it("No PR yet offers Answer on an agent waiting on a permission", () => {
    const waiting = agent("a1", "w", { requiresAttention: true, attentionReason: "permission" });
    expect(one(done, null, { git: git(true, 0), agents: [waiting] }).action?.id).toBe("answer");
  });

  it("In flight: gates, what it waits on, the project; no action", () => {
    const working = one({ ...ws("w", "docksnap"), indicator: "running" }, pr());
    expect(lineText(working.line2)).toBe("#412 Review: none yet agent working · docksnap");
    expect(working.action).toBeNull();
    expect(lineText(one(ws("w", "docksnap"), pr({ state: "draft" })).line2)).toBe("#412 draft · docksnap");
    expect(lineText(one(ws("w", "docksnap"), pr({ ci: { state: "running", counts: null } })).line2)).toBe(
      "#412 Checks running Review: none yet checks running · docksnap",
    );
  });

  it("Landed: badge, state, the project; Archive", () => {
    const queue = one(ws("w", "docksnap"), pr({ state: "merged" }));
    expect(queue.line2[0]).toEqual({ kind: "pr", pr: expect.objectContaining({ state: "merged" }), words: false });
    expect(lineText(queue.line2)).toBe("#412 merged · docksnap");
    expect(queue.action).toEqual({ id: "archive", label: "Archive", icon: null, kind: "default", reasons: [] });
  });

  it("Landed warns and archives in the danger style when it holds work", () => {
    const queue = one(ws("w", "docksnap"), pr({ state: "closed" }), { git: git(true, 2) });
    expect(lineText(queue.line2)).toBe(
      "#412 closed Holds work uncommitted changes, 2 commits not pushed · docksnap",
    );
    expect(queue.line2.find((part) => part.kind === "glyph")).toMatchObject({ icon: "TriangleAlert", tone: "warning" });
    expect(queue.action).toEqual({
      id: "archive",
      label: "Archive",
      icon: null,
      kind: "danger",
      reasons: ["uncommitted changes", "2 commits not pushed"],
    });
  });
});

describe("Landed holds work", () => {
  const landed = (gitInfo: GitInfo, state: "merged" | "closed" = "closed") => {
    const workspace = ws("w", "docksnap");
    const { sections } = shipSections(
      shipInput([workspace], { prs: { w: pr({ state }) }, gits: { w: gitInfo } }),
      [],
    );
    const queue = row(sections, "landed");
    return queue.action?.id === "archive" ? queue.action.reasons : null;
  };

  it("counts a never-pushed branch's commits", () => {
    expect(landed(git(false, null, 2))).toEqual(["2 commits not pushed"]);
  });

  it("counts commits ahead of the base once the upstream is gone", () => {
    expect(landed(git(false, null, 1))).toEqual(["1 commit not pushed"]);
  });

  it("is git status unknown when neither count is given", () => {
    expect(landed(git(false, null, null))).toEqual(["git status unknown"]);
  });

  it("lists uncommitted changes, and unknown counts after them", () => {
    expect(landed(git(true, null, null))).toEqual(["uncommitted changes", "git status unknown"]);
    expect(landed(git(true, 0))).toEqual(["uncommitted changes"]);
  });

  it("ignores commits ahead of the base on a merged PR whose upstream is gone, but not a dirty tree", () => {
    expect(landed(git(false, null, 3), "merged")).toEqual([]);
    expect(landed(git(true, null, 3), "merged")).toEqual(["uncommitted changes"]);
    expect(landed(git(null, null, 3), "merged")).toEqual(["git status unknown"]);
    expect(landed(git(false, 2), "merged")).toEqual(["2 commits not pushed"]);
  });
});

describe("Landed with the remote branch deleted", () => {
  it("says remote branch deleted and archives with that confirmation", () => {
    const workspace = ws("w", "docksnap");
    const { sections } = shipSections(
      shipInput([workspace], { prs: { w: pr({ state: "merged" }) }, gits: { w: git(false, null, 3) } }),
      [],
    );
    const queue = row(sections, "landed");
    expect(lineText(queue.line2)).toBe("#412 merged remote branch deleted · docksnap");
    expect(queue.line2.some((part) => part.kind === "glyph")).toBe(false);
    expect(queue.action).toEqual({
      id: "archive",
      label: "Archive",
      icon: null,
      kind: "danger",
      reasons: [],
      branchDeleted: true,
    });
    expect(queue.risk).toEqual({ reasons: [], branchDeleted: true });
  });

  it("gives the row menu the risk of every Landed row", () => {
    const workspace = ws("w", "docksnap");
    const { sections } = shipSections(
      shipInput([workspace], { prs: { w: pr({ state: "closed" }) }, gits: { w: git(true, 0) } }),
      [],
    );
    expect(row(sections, "landed").risk).toEqual({ reasons: ["uncommitted changes"], branchDeleted: false });
  });
});

describe("row menu risk", () => {
  it("gives every row the risk while the git family is healthy, and none while it isn't", () => {
    const data = (health: FeedHealth) =>
      shipInput([ws("w", "docksnap")], { prs: { w: pr({ review: "approved" }) }, gits: { w: git(false, 2) } }, { health });
    expect(row(shipSections(data(healthy), []).sections, "merge").risk).toEqual({
      reasons: ["2 commits not pushed"],
      branchDeleted: false,
    });
    expect(row(shipSections(data({ pr: true, git: false }), []).sections, "merge").risk).toBeUndefined();
  });
});

describe("Landed Archive while an agent works", () => {
  it("hides the button while the indicator is running or needs input, keeping the menu's risk", () => {
    for (const indicator of ["running", "needs_input"] as const) {
      const { sections } = shipSections(
        shipInput([ws("w", "docksnap", { indicator })], { prs: { w: pr({ state: "merged" }) } }),
        [],
      );
      const queue = row(sections, "landed");
      expect(queue.action).toBeNull();
      expect(queue.risk).toEqual({ reasons: [], branchDeleted: false });
    }
  });
});

describe("shipArchiveOk", () => {
  const nothing = { reasons: [], branchDeleted: false };
  const data = (
    workspace = ws("w", "docksnap"),
    gitInfo: GitInfo = clean,
    options: Parameters<typeof shipInput>[2] = {},
    state: "merged" | "closed" | "open" = "merged",
  ) => shipInput([workspace], { prs: { w: pr({ state }) }, gits: { w: gitInfo } }, options);

  it("archives a Landed row whose risk didn't grow", () => {
    expect(shipArchiveOk(key("w"), nothing, data())).toBe(true);
    const shown = { reasons: ["uncommitted changes"], branchDeleted: false };
    expect(shipArchiveOk(key("w"), shown, data(undefined, git(true, 0)))).toBe(true);
  });

  it("refuses when the reasons grew or branch deleted changed", () => {
    expect(shipArchiveOk(key("w"), nothing, data(undefined, git(true, 0)))).toBe(false);
    expect(shipArchiveOk(key("w"), nothing, data(undefined, git(false, null, 3)))).toBe(false);
    expect(shipArchiveOk(key("w"), { reasons: [], branchDeleted: true }, data())).toBe(false);
  });

  it("refuses once the row has left Landed, or its agent is working or waiting", () => {
    expect(shipArchiveOk(key("w"), nothing, data(undefined, clean, {}, "open"))).toBe(false);
    expect(shipArchiveOk(key("w"), nothing, data(ws("w", "docksnap", { indicator: "running" })))).toBe(false);
    expect(shipArchiveOk(key("w"), nothing, data(ws("w", "docksnap", { indicator: "waiting" })))).toBe(false);
    expect(shipArchiveOk(key("w"), nothing, data(ws("w", "docksnap", { indicator: "needs_input" })))).toBe(false);
    expect(shipArchiveOk(key("x"), nothing, data())).toBe(false);
  });

  it("refuses while the host reloads or a family is in error", () => {
    expect(shipArchiveOk(key("w"), nothing, data(undefined, clean, { loaded: () => false }))).toBe(false);
    expect(shipArchiveOk(key("w"), nothing, data(undefined, clean, { health: { pr: true, git: false } }))).toBe(false);
    expect(shipArchiveOk(key("w"), nothing, data(undefined, clean, { health: { pr: false, git: true } }))).toBe(false);
  });
});

describe("shipStrip and search", () => {
  it("counts the listed sections", () => {
    const workspaces = [ws("a", "brain"), ws("b", "brain"), ws("c", "brain", { indicator: "running" })];
    const { sections } = shipSections(
      shipInput(workspaces, { prs: { a: pr({ review: "approved" }), b: pr({ review: "approved" }), c: pr() } }),
      [],
    );
    expect(shipStrip(sections)).toBe("2 to merge · 0 to review · 0 blocked · 1 in flight");
    expect(shipStrip([])).toBe("0 to merge · 0 to review · 0 blocked · 0 in flight");
  });

  it("matches failing check names", () => {
    const text = shipSearchText(new Map([[key("a"), pr({ failing: ["lint", "e2e"] })], [key("b"), pr()]]));
    expect(text).toEqual(new Map([[key("a"), "lint e2e"]]));
  });
});

describe("Ship node identity", () => {
  it("reuses a row's node, and its section's, when nothing the row shows changed", () => {
    const build = (bTitle: string) =>
      shipInput(
        [ws("a", "brain", { title: "A" }), ws("b", "brain", { title: bTitle }), ws("c", "brain", { title: "C" })],
        { prs: { a: pr(), b: pr(), c: pr({ review: "approved" }) } },
        { agents: [agent("a1", "a")] },
      );
    const first = shipSections(build("B"), []);
    // Rebuilt inputs with equal values, as a feed tick or an unrelated workspace change gives.
    const same = shipSections(build("B"), [], first);
    expect(same.sections[0]).toBe(first.sections[0]);
    expect(same.sections[1]).toBe(first.sections[1]);
    const renamed = shipSections(build("B2"), [], first);
    const review = find(renamed.sections, "review");
    const before = find(first.sections, "review");
    expect(review).not.toBe(before);
    expect(review?.children[0]).toBe(before?.children[0]);
    expect(review?.children[1]).not.toBe(before?.children[1]);
    expect(review?.children[1]?.title).toBe("B2");
    expect(find(renamed.sections, "merge")).toBe(find(first.sections, "merge"));
  });

  it("builds a fresh node when the row's PR, git or agent changes", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const blocked = (failing: string[], agents: AgentDetail[]) =>
      shipInput(workspaces, { prs: { a: pr({ ci: ci("failed", 0, 1), failing }) } }, { agents });
    const first = shipSections(blocked(["lint"], [agent("a1", "a")]), []);
    const node = (result: ReturnType<typeof shipSections>) => find(result.sections, "blocked")?.children[0];
    expect(node(shipSections(blocked(["lint"], [agent("a1", "a")]), [], first))).toBe(node(first));
    expect(node(shipSections(blocked(["test"], [agent("a1", "a")]), [], first))).not.toBe(node(first));
    expect(node(shipSections(blocked(["lint"], [agent("a2", "a")]), [], first))).not.toBe(node(first));
  });
});

describe("Ship search end to end", () => {
  it("finds a row by a failing check name, with the strip counting only what matches", () => {
    const workspaces = [ws("a", "brain", { title: "Rates" }), ws("b", "brain", { title: "Labels" })];
    const prs = {
      a: pr({ ci: ci("failed", 1, 1), failing: ["e2e-checkout"] }),
      b: pr({ ci: ci("failed", 1, 1), failing: ["lint"] }),
    };
    const data = shipInput(workspaces, { prs });
    const { sections } = shipSections(data, []);
    const search = (query: string) =>
      searchSections(sections, query.split(" "), new Map(), data.index, new Map(), shipSearchText(data.prs));
    const found = search("checkout");
    expect(found.sections.flatMap((section) => section.children.map((node) => node.title))).toEqual(["Rates"]);
    expect(found.firstWorkspace).toBe(key("a"));
    expect(shipStrip(found.sections)).toBe("0 to merge · 0 to review · 1 blocked · 0 in flight");
    // Terms AND across the row's fields: a check name and the title.
    expect(search("lint labels").sections.flatMap((section) => section.children.map((node) => node.title))).toEqual([
      "Labels",
    ]);
    expect(search("lint rates").sections).toEqual([]);
  });
});

describe("shipEmpty", () => {
  it("explains an empty Ship", () => {
    expect(shipEmpty({ unavailable: false, searching: false })).toEqual({
      title: "No pull requests",
      body: "Nothing open, nothing unpushed.",
    });
    expect(shipEmpty({ unavailable: true, searching: false })).toEqual({
      title: "Pull request status is unavailable",
      body: "Ship needs PR data from Paseo. The other views still work.",
    });
    expect(shipEmpty({ unavailable: false, searching: true })).toEqual({ title: "No matches", body: null });
  });
});
