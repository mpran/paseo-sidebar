import { describe, expect, it } from "vitest";
import {
  type CleanupInput,
  archiveSkippedToast,
  type BulkOutcome,
  type TerminalInfo,
  archiveAllTargets,
  bulkArchiveToast,
  captureCleanupHold,
  cleanupBucket,
  cleanupEligible,
  cleanupEmpty,
  cleanupNotice,
  cleanupSections,
  cleanupStrip,
  archivePressOk,
  cleanupArchiveOk,
  currentCleanupSection,
  idleSince,
  idleText,
  killTargets,
  killToast,
  killUnavailableToast,
  liveKillTargets,
  restrictArchiveAll,
  runBulkArchive,
  runKills,
} from "../shared/cleanup";
import type { AgentDetail, QueueFields } from "../shared/entities";
import type { GitInfo, ScriptInfo } from "../shared/git";
import type { FeedHealth, PrInfo } from "../shared/pr";
import { lineText } from "../shared/queues";
import type { WorkspaceInfo } from "../shared/tree";
import { type SectionNode, searchSections } from "../shared/views";
import { DAY, HOUR, MIN, NOW, agent as treeAgent, input, key, ws as baseWs, workerOf } from "./fixtures";

type CleanWs = WorkspaceInfo & QueueFields;

const ws = (
  id: string,
  project: string,
  { kind = "worktree", diffStat = null, ...options }: Partial<Omit<CleanWs, "key" | "projectKey">> = {},
): CleanWs => ({ ...baseWs(id, project, { createdAt: NOW - 10 * DAY, ...options }), kind, diffStat });

const pr = (fields: Partial<PrInfo> = {}): PrInfo => ({
  number: 412,
  url: "https://github.com/o/r/pull/412",
  title: "Rates",
  state: "merged",
  ci: null,
  review: null,
  mergeable: null,
  baseRef: "main",
  headRef: "feat/rates",
  failing: [],
  ...fields,
});
const git = (
  dirty: boolean | null,
  ahead: number | null,
  aheadOfBase: number | null = null,
  scripts: ScriptInfo[] = [],
): GitInfo => ({ runtime: { dirty, ahead, aheadOfBase, branch: "feat/rates" }, scripts });
const clean = git(false, 0);
const script = (name: string, running: boolean, terminalId: string | null = null): ScriptInfo => ({
  name,
  running,
  terminalId,
});
const terminal = (id: string): TerminalInfo => ({ key: JSON.stringify(["mac", id]), id });

const healthy: FeedHealth = { pr: true, git: true };

const detailAgent = (id: string, workspace: string, fields: Partial<AgentDetail> = {}): AgentDetail => ({
  key: key(id),
  workspaceKey: key(workspace),
  status: "idle",
  requiresAttention: false,
  attentionReason: null,
  lastActivityAt: null,
  createdAt: 1,
  currentModeId: null,
  background: false,
  parentAgentKey: null,
  title: `Agent ${id}`,
  ...fields,
});

function cleanupInput(
  workspaces: CleanWs[],
  data: {
    prs?: Record<string, PrInfo>;
    /** null: the feed has no git entry for it. */
    gits?: Record<string, GitInfo | null>;
    terminals?: Record<string, TerminalInfo[]>;
  } = {},
  options: {
    health?: FeedHealth;
    agents?: AgentDetail[];
    treeAgents?: ReturnType<typeof treeAgent>[];
    now?: number;
    loaded?: (hostId: string) => boolean;
    terminalsKnown?: string[];
  } = {},
): CleanupInput {
  const base = input(workspaces, options.treeAgents ?? []);
  const gits = new Map(workspaces.map((workspace) => [workspace.key, clean]));
  for (const [id, info] of Object.entries(data.gits ?? {}))
    if (info === null) gits.delete(key(id));
    else gits.set(key(id), info);
  return {
    ...base,
    prs: new Map(Object.entries(data.prs ?? {}).map(([id, info]) => [key(id), info])),
    gits,
    health: options.health ?? healthy,
    agents: options.agents ?? [],
    fields: new Map(
      workspaces.map((workspace) => [workspace.key, { kind: workspace.kind, diffStat: workspace.diffStat }]),
    ),
    terminals: new Map(Object.entries(data.terminals ?? {}).map(([id, list]) => [key(id), list])),
    now: options.now ?? NOW,
    loaded: options.loaded ?? (() => true),
    terminalsKnown: new Set(options.terminalsKnown ?? ["mac"]),
  };
}

const ids = (sections: readonly SectionNode[]) => sections.map((section) => section.key);
const find = (sections: readonly SectionNode[], id: string) =>
  sections.find((section) => section.key === `section:cleanup:${id}`);
const titles = (section: SectionNode | undefined) => section?.children.map((row) => row.title) ?? [];
const row = (sections: readonly SectionNode[], id: string, index = 0) => {
  const found = find(sections, id)?.children[index];
  if (!found?.queue) throw new Error(`no queue row ${id}[${index}]`);
  return found.queue;
};

// ------------------------------------------------------------------ eligibility

describe("cleanupEligible", () => {
  const eligible = (workspace: CleanWs, liveWorkers = false) =>
    cleanupEligible(workspace, workspace.kind, liveWorkers);

  it("takes a finished worktree", () => {
    expect(eligible(ws("w", "brain"))).toBe(true);
    expect(eligible(ws("w", "brain", { indicator: "attention" }))).toBe(true);
    expect(eligible(ws("w", "brain", { indicator: "failed" }))).toBe(true);
  });

  it("leaves out anything but a worktree, and an unknown kind", () => {
    expect(eligible(ws("w", "brain", { kind: "local_checkout" }))).toBe(false);
    expect(eligible(ws("w", "brain", { kind: "checkout" }))).toBe(false);
    expect(eligible(ws("w", "brain", { kind: "directory" }))).toBe(false);
    expect(cleanupEligible(ws("w", "brain"), null, false)).toBe(false);
  });

  it("leaves out waiting workspaces: archiving would kill their background work", () => {
    expect(eligible(ws("w", "brain", { indicator: "waiting" }))).toBe(false);
  });

  it("leaves out pinned and archiving workspaces", () => {
    expect(eligible(ws("w", "brain", { pinnedAt: "2026-01-01T00:00:00.000Z" }))).toBe(false);
    expect(eligible(ws("w", "brain", { archiving: true }))).toBe(false);
  });

  it("leaves out working and waiting agents", () => {
    expect(eligible(ws("w", "brain", { indicator: "running" }))).toBe(false);
    expect(eligible(ws("w", "brain", { indicator: "needs_input" }))).toBe(false);
  });

  it("leaves out a coordinator with a worker below it that isn't done", () => {
    expect(eligible(ws("w", "brain"), true)).toBe(false);
  });
});

describe("live workers", () => {
  it("looks at workers nested at any depth, and lists a coordinator whose workers are all done", () => {
    const coordinator = ws("c", "brain", { title: "C" });
    const worker = ws("w1", "brain", { title: "W1", ...workerOf("ca") });
    const nested = (indicator: WorkspaceInfo["indicator"]) =>
      ws("w2", "brain", { title: "W2", indicator, ...workerOf("w1a") });
    const treeAgents = [treeAgent("ca", "c"), treeAgent("w1a", "w1")];
    const listed = (indicator: WorkspaceInfo["indicator"]) =>
      cleanupSections(
        cleanupInput([coordinator, worker, nested(indicator)], { prs: { c: pr() } }, { treeAgents }),
        [],
      ).sections.flatMap((section) => section.children.map((node) => node.title));
    expect(listed("running")).not.toContain("C");
    expect(listed("running")).not.toContain("W1");
    expect(listed("failed")).not.toContain("C");
    expect(listed("done")).toContain("C");
  });
});

// ------------------------------------------------------------------ idle

describe("idleSince", () => {
  it("takes the latest of agent activity, last prompt and status change", () => {
    const workspace = ws("w", "brain", { lastPromptAt: 5, statusEnteredAt: 3, createdAt: 1 });
    expect(idleSince(workspace, [])).toBe(5);
    expect(idleSince(workspace, [detailAgent("a", "w", { lastActivityAt: 9 })])).toBe(9);
    expect(idleSince({ ...workspace, statusEnteredAt: 12 }, [detailAgent("a", "w", { lastActivityAt: 9 })])).toBe(12);
  });

  it("ignores background agents", () => {
    const workspace = ws("w", "brain", { lastPromptAt: 5, createdAt: 1 });
    expect(idleSince(workspace, [detailAgent("a", "w", { lastActivityAt: 9, background: true })])).toBe(5);
  });

  it("falls back to the creation time, then null", () => {
    expect(idleSince(ws("w", "brain", { createdAt: 1 }), [])).toBe(1);
    expect(idleSince(ws("w", "brain", { createdAt: null }), [])).toBeNull();
    expect(idleSince(ws("w", "brain", { createdAt: 1 }), [detailAgent("a", "w", { lastActivityAt: null })])).toBe(1);
  });
});

describe("idleText", () => {
  it("says how long, in days past a week", () => {
    expect(idleText(NOW - 30_000, NOW)).toBe("idle <1m");
    expect(idleText(NOW - 5 * MIN, NOW)).toBe("idle 5m");
    expect(idleText(NOW - 3 * HOUR, NOW)).toBe("idle 3h");
    expect(idleText(NOW - 2 * DAY, NOW)).toBe("idle 2d");
    expect(idleText(NOW - 12 * DAY, NOW)).toBe("idle 12d");
  });
});

// ------------------------------------------------------------------ buckets

describe("cleanupBucket", () => {
  const facts = (fields: Partial<Parameters<typeof cleanupBucket>[0]> = {}) => ({
    indicator: "done" as const,
    pr: null,
    git: clean,
    health: healthy,
    idleAt: NOW - 8 * DAY,
    now: NOW,
    terminals: [],
    ...fields,
  });

  it("is safe to archive: merged, an upstream count, nothing held", () => {
    expect(cleanupBucket(facts({ pr: pr(), git: git(false, 0, 3) }))).toBe("safe");
  });

  it("is merged, branch deleted: clean tree, no upstream count, whatever is ahead of the base", () => {
    expect(cleanupBucket(facts({ pr: pr(), git: git(false, null, 3) }))).toBe("deleted");
    expect(cleanupBucket(facts({ pr: pr(), git: git(false, null, null) }))).toBe("deleted");
  });

  it("puts a dirty or unknown tree on a merged PR in Holds work, even with the branch gone", () => {
    expect(cleanupBucket(facts({ pr: pr(), git: git(true, null, 3) }))).toBe("holds");
    expect(cleanupBucket(facts({ pr: pr(), git: git(null, null, 3) }))).toBe("holds");
    expect(cleanupBucket(facts({ pr: pr(), git: git(true, 0) }))).toBe("holds");
    expect(cleanupBucket(facts({ pr: pr(), git: git(false, 2) }))).toBe("holds");
  });

  it("holds a merged PR's clean tree with no upstream on a detached HEAD or another branch", () => {
    const on = (branch: string | null): GitInfo => ({
      runtime: { dirty: false, ahead: null, aheadOfBase: 0, branch },
      scripts: [],
    });
    expect(cleanupBucket(facts({ pr: pr(), git: on(null) }))).toBe("holds");
    expect(cleanupBucket(facts({ pr: pr(), git: on("other") }))).toBe("holds");
  });

  it("is PR closed when closed without merge and clean", () => {
    expect(cleanupBucket(facts({ pr: pr({ state: "closed" }) }))).toBe("closed");
    expect(cleanupBucket(facts({ pr: pr({ state: "closed" }), git: git(false, null, 2) }))).toBe("holds");
  });

  it("is idle 7+ days without a PR when clean", () => {
    expect(cleanupBucket(facts())).toBe("idle");
    expect(cleanupBucket(facts({ idleAt: NOW - 7 * DAY }))).toBe("idle");
    expect(cleanupBucket(facts({ idleAt: NOW - 7 * DAY + 1 }))).toBeNull();
    expect(cleanupBucket(facts({ idleAt: null }))).toBeNull();
    expect(cleanupBucket(facts({ git: git(true, 0) }))).toBe("holds");
  });

  it("never treats unknown git status as safe", () => {
    for (const unknown of [null, { runtime: null, scripts: [] }, git(null, 0), git(false, null, null)]) {
      expect(cleanupBucket(facts({ git: unknown }))).toBe("holds");
      expect(cleanupBucket(facts({ pr: pr({ state: "closed" }), git: unknown }))).toBe("holds");
    }
    expect(cleanupBucket(facts({ pr: pr(), git: null }))).toBe("holds");
    expect(cleanupBucket(facts({ pr: pr(), git: git(null, 0) }))).toBe("holds");
  });

  it("leaves open PRs and young clean workspaces out", () => {
    expect(cleanupBucket(facts({ pr: pr({ state: "open" }) }))).toBeNull();
    expect(cleanupBucket(facts({ pr: pr({ state: "draft" }) }))).toBeNull();
    expect(cleanupBucket(facts({ idleAt: NOW - DAY }))).toBeNull();
    expect(cleanupBucket(facts({ idleAt: NOW - DAY, git: git(true, 0) }))).toBeNull();
  });

  it("is still running when done with live terminals or a running script", () => {
    const young = { idleAt: NOW - DAY };
    expect(cleanupBucket(facts({ ...young, terminals: [terminal("t1")] }))).toBe("running");
    expect(cleanupBucket(facts({ ...young, git: git(false, 0, null, [script("dev", true)]) }))).toBe("running");
    expect(cleanupBucket(facts({ ...young, git: git(false, 0, null, [script("dev", false)]) }))).toBeNull();
    expect(cleanupBucket(facts({ ...young, indicator: "attention", terminals: [terminal("t1")] }))).toBeNull();
    expect(cleanupBucket(facts({ pr: pr({ state: "open" }), terminals: [terminal("t1")] }))).toBe("running");
  });

  it("takes the first match: a merged PR with terminals is safe, not still running", () => {
    expect(cleanupBucket(facts({ pr: pr(), terminals: [terminal("t1")] }))).toBe("safe");
  });

  it("with the PR or git family in error, only still running from what it can see", () => {
    const prDown = { pr: true, git: false } as const;
    expect(cleanupBucket(facts({ pr: pr(), health: { pr: false, git: true } }))).toBeNull();
    expect(cleanupBucket(facts({ health: prDown }))).toBeNull();
    expect(cleanupBucket(facts({ health: prDown, terminals: [terminal("t1")] }))).toBe("running");
    // Scripts come from the git family: unknown while it's in error.
    expect(cleanupBucket(facts({ health: prDown, git: git(false, 0, null, [script("dev", true)]) }))).toBeNull();
    expect(
      cleanupBucket(facts({ pr: pr(), health: { pr: false, git: true }, git: git(false, 0, null, [script("dev", true)]) })),
    ).toBe("running");
  });
});

// ------------------------------------------------------------------ sections

describe("cleanupSections", () => {
  it("orders sections and gives each its icon, tone and tooltip", () => {
    const workspaces = [
      ws("run", "brain", { title: "Run", lastPromptAt: NOW - DAY }),
      ws("hold", "brain", { title: "Hold" }),
      ws("idle", "brain", { title: "Idle" }),
      ws("closed", "brain", { title: "Closed" }),
      ws("gone", "brain", { title: "Gone" }),
      ws("safe", "brain", { title: "Safe" }),
    ];
    const { sections, unavailable } = cleanupSections(
      cleanupInput(workspaces, {
        prs: { hold: pr(), closed: pr({ state: "closed" }), gone: pr(), safe: pr() },
        gits: { hold: git(true, 0), gone: git(false, null, 4) },
        terminals: { run: [terminal("t1")] },
      }),
      [],
    );
    expect(unavailable).toBeNull();
    expect(ids(sections)).toEqual([
      "section:cleanup:safe",
      "section:cleanup:deleted",
      "section:cleanup:closed",
      "section:cleanup:idle",
      "section:cleanup:holds",
      "section:cleanup:running",
    ]);
    expect(sections.map((section) => [section.label, section.icon, section.tone, section.tooltip ?? null])).toEqual([
      ["Safe to archive", "GitMerge", "attention", "PR merged, tree clean, nothing unpushed"],
      ["Merged, branch deleted", "GitMerge", null, "PR merged, remote branch deleted. Archive one at a time"],
      ["PR closed", "GitPullRequestClosed", "failed", null],
      ["Idle 7+ days", "Clock", null, null],
      ["Holds work", "TriangleAlert", "needs_input", "Would lose uncommitted or unpushed work. Never in a bulk action"],
      ["Still running", "Terminal", "running", "Agent done, terminals or scripts alive"],
    ]);
  });

  it("hides empty sections and leaves out what isn't eligible", () => {
    const workspaces = [
      ws("pinned", "brain", { pinnedAt: "2026-01-01T00:00:00.000Z" }),
      ws("main", "brain", { kind: "local_checkout" }),
      ws("busy", "brain", { indicator: "running" }),
    ];
    const prs = { pinned: pr(), main: pr(), busy: pr() };
    expect(cleanupSections(cleanupInput(workspaces, { prs }), []).sections).toEqual([]);
  });

  it("orders rows longest idle first, then title, then key; unknown idle last", () => {
    const workspaces = [
      ws("c", "brain", { title: "C", createdAt: NOW - 9 * DAY }),
      ws("b2", "brain", { title: "B", createdAt: NOW - 12 * DAY }),
      ws("a", "brain", { title: "A", createdAt: NOW - 12 * DAY }),
      ws("b1", "brain", { title: "B", createdAt: NOW - 12 * DAY }),
      ws("n", "brain", { title: "N", createdAt: null }),
    ];
    const prs = Object.fromEntries(workspaces.map((workspace) => [workspace.name, pr({ state: "closed" })]));
    const { sections } = cleanupSections(cleanupInput(workspaces, { prs }), []);
    expect(find(sections, "closed")?.children.map((node) => node.workspaceKey)).toEqual([
      key("a"),
      key("b1"),
      key("b2"),
      key("c"),
      key("n"),
    ]);
  });

  it("gives rows the context and no title-line time; idle is on line 2", () => {
    const { sections } = cleanupSections(cleanupInput([ws("a", "docksnap")], { prs: { a: pr() } }), []);
    expect(find(sections, "safe")?.children[0]?.detail).toMatchObject({
      context: "Fivetro › WarehouseNow › docksnap",
      inline: "docksnap",
      since: null,
    });
  });

  it("reports the git family in error first, then the PR family, keeping Still running", () => {
    const workspaces = [ws("a", "brain", { lastPromptAt: NOW - DAY }), ws("b", "brain")];
    const data = { prs: { b: pr() }, terminals: { a: [terminal("t1")] } };
    const gitDown = cleanupSections(cleanupInput(workspaces, data, { health: { pr: true, git: false } }), []);
    expect(gitDown.unavailable).toBe("git");
    expect(ids(gitDown.sections)).toEqual(["section:cleanup:running"]);
    const prDown = cleanupSections(cleanupInput(workspaces, data, { health: { pr: false, git: true } }), []);
    expect(prDown.unavailable).toBe("pr");
    expect(ids(prDown.sections)).toEqual(["section:cleanup:running"]);
    expect(cleanupSections(cleanupInput(workspaces, data, { health: { pr: false, git: false } }), []).unavailable).toBe(
      "git",
    );
  });
});

describe("Cleanup rows", () => {
  const one = (
    workspace: CleanWs,
    info: PrInfo | null,
    options: { git?: GitInfo; terminals?: TerminalInfo[]; health?: FeedHealth; terminalsKnown?: string[] } = {},
  ) => {
    const { sections } = cleanupSections(
      cleanupInput(
        [workspace],
        {
          prs: info ? { [workspace.name]: info } : {},
          gits: { [workspace.name]: options.git ?? clean },
          terminals: options.terminals ? { [workspace.name]: options.terminals } : {},
        },
        { health: options.health, terminalsKnown: options.terminalsKnown },
      ),
      [],
    );
    const node = sections[0]?.children[0];
    if (!node?.queue) throw new Error("no row");
    return { section: sections[0]!.key, queue: node.queue };
  };
  const old = ws("w", "docksnap", { createdAt: NOW - 10 * DAY });

  it("Safe to archive: badge, merged, idle, project; Archive", () => {
    const { queue } = one(old, pr());
    expect(queue.line2[0]).toEqual({ kind: "pr", pr: expect.objectContaining({ state: "merged" }), words: false });
    expect(lineText(queue.line2)).toBe("#412 merged · idle 10d · docksnap");
    expect(queue.action).toEqual({ id: "archive", label: "Archive", icon: null, kind: "default", reasons: [] });
    expect(queue.risk).toEqual({ reasons: [], branchDeleted: false });
  });

  it("Merged, branch deleted: says so and archives with its own confirmation", () => {
    const { section, queue } = one(old, pr(), { git: git(false, null, 3) });
    expect(section).toBe("section:cleanup:deleted");
    expect(lineText(queue.line2)).toBe("#412 merged · remote branch deleted · idle 10d · docksnap");
    expect(queue.action).toEqual({
      id: "archive",
      label: "Archive",
      icon: null,
      kind: "default",
      reasons: [],
      branchDeleted: true,
    });
    expect(queue.risk).toEqual({ reasons: [], branchDeleted: true });
  });

  it("PR closed: closed, not merged", () => {
    const { queue } = one(old, pr({ state: "closed" }));
    expect(lineText(queue.line2)).toBe("#412 closed, not merged · idle 10d · docksnap");
    expect(queue.action?.id).toBe("archive");
  });

  it("Idle 7+ days: no PR, clean", () => {
    const { queue } = one(old, null);
    expect(lineText(queue.line2)).toBe("no PR · clean · idle 10d · docksnap");
    expect(queue.action?.id).toBe("archive");
  });

  it("Holds work: warning, reasons and size; PR, state, idle and project below; Open", () => {
    const { queue } = one({ ...old, diffStat: { additions: 4, deletions: 1 } }, pr({ state: "closed" }), {
      git: git(true, 2),
    });
    expect(queue.line2[0]).toMatchObject({ kind: "glyph", icon: "TriangleAlert", tone: "warning" });
    expect(lineText(queue.line2)).toBe("Holds work uncommitted changes, 2 commits not pushed +4 −1");
    expect(lineText(queue.line3Parts ?? [])).toBe("#412 closed · idle 10d · docksnap");
    expect(queue.action).toEqual({ id: "review", label: "Open", icon: null, kind: "default" });
    expect(queue.risk).toEqual({ reasons: ["uncommitted changes", "2 commits not pushed"], branchDeleted: false });
    expect(queue.tooltip).toBe("Holds work uncommitted changes, 2 commits not pushed +4 −1\n#412 closed · idle 10d · docksnap");
  });

  it("Holds work without a PR, and with unknown status", () => {
    const { queue } = one(old, null, { git: git(null, null) });
    expect(lineText(queue.line2)).toBe("Holds work git status unknown");
    expect(lineText(queue.line3Parts ?? [])).toBe("idle 10d · docksnap");
  });

  it("Still running: what's alive, idle, project; Kill with its targets", () => {
    const young = ws("w", "docksnap", { createdAt: NOW - DAY });
    const { queue } = one(young, null, {
      git: git(false, 0, null, [script("dev", true, "t9"), script("db", false, "t8")]),
      terminals: [terminal("t1"), terminal("t2"), terminal("t9")],
    });
    expect(lineText(queue.line2)).toBe("2 terminals · 1 script running · idle 1d · docksnap");
    expect(queue.action).toEqual({
      id: "kill",
      label: "Kill",
      icon: "Terminal",
      kind: "default",
      targets: [
        { terminalKey: terminal("t1").key, terminalId: "t1" },
        { terminalKey: terminal("t2").key, terminalId: "t2" },
        { terminalKey: terminal("t9").key, terminalId: "t9" },
      ],
    });
  });

  it("Still running offers no Kill when nothing has a terminal", () => {
    const young = ws("w", "docksnap", { createdAt: NOW - DAY });
    const { queue } = one(young, null, { git: git(false, 0, null, [script("dev", true)]) });
    expect(lineText(queue.line2)).toBe("1 script running · idle 1d · docksnap");
    expect(queue.action).toBeNull();
  });

  it("Still running says terminals are unknown for a host it can't list them for, and offers no Kill", () => {
    const young = ws("w", "docksnap", { createdAt: NOW - DAY });
    const { queue } = one(young, null, {
      git: git(false, 0, null, [script("dev", true, "t9")]),
      terminalsKnown: [],
    });
    expect(lineText(queue.line2)).toBe("1 script running · terminals unknown · idle 1d · docksnap");
    expect(queue.action).toBeNull();
  });

  it("Still running counts terminals only while the git family is in error, with no risk", () => {
    const young = ws("w", "docksnap", { createdAt: NOW - DAY });
    const { queue } = one(young, null, {
      git: git(false, 0, null, [script("dev", true, "t9")]),
      terminals: [terminal("t1")],
      health: { pr: true, git: false },
    });
    expect(lineText(queue.line2)).toBe("1 terminal · idle 1d · docksnap");
    expect(queue.risk).toBeUndefined();
  });
});

// ------------------------------------------------------------------ holds, strip, search

describe("Cleanup held row", () => {
  it("keeps the opened row in its section and place, with the action of where it is now", () => {
    const workspaces = [
      ws("a", "brain", { title: "A", createdAt: NOW - 12 * DAY }),
      ws("b", "brain", { title: "B", createdAt: NOW - 11 * DAY }),
      ws("c", "brain", { title: "C", createdAt: NOW - 10 * DAY }),
    ];
    const prs = { a: pr(), b: pr(), c: pr() };
    const before = cleanupInput(workspaces, { prs });
    const hold = captureCleanupHold(workspaces[1]!, before);
    expect(hold).toEqual({ workspaceKey: key("b"), mode: "cleanup", section: "safe", activity: NOW - 11 * DAY });
    // Opening B: the user edits a file, so it now holds work.
    const after = cleanupInput(workspaces, { prs, gits: { b: git(true, 0) } });
    const { sections } = cleanupSections(after, [hold]);
    expect(titles(find(sections, "safe"))).toEqual(["A", "B", "C"]);
    expect(find(sections, "holds")).toBeUndefined();
    expect(row(sections, "safe", 1).action).toEqual({ id: "review", label: "Open", icon: null, kind: "default" });
    expect(row(sections, "safe", 1).risk).toEqual({ reasons: ["uncommitted changes"], branchDeleted: false });
    // Archive all never takes it.
    expect(archiveAllTargets(find(sections, "safe")!)).toEqual([key("a"), key("c")]);
  });

  it("a held row that's no longer listed has no action", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const hold = captureCleanupHold(workspaces[0]!, cleanupInput(workspaces, { prs: { a: pr() } }));
    const running = cleanupInput([{ ...workspaces[0]!, indicator: "running" }], { prs: { a: pr() } });
    const { sections } = cleanupSections(running, [hold]);
    expect(row(sections, "safe").action).toBeNull();
    expect(row(sections, "safe").risk).toBeUndefined();
  });

  it("ignores holds from another mode, and captures none for an unlisted workspace", () => {
    const workspaces = [ws("a", "brain", { title: "A" })];
    const other = { workspaceKey: key("a"), mode: "ship" as const, section: "holds", activity: 0 };
    expect(ids(cleanupSections(cleanupInput(workspaces, { prs: { a: pr() } }), [other]).sections)).toEqual([
      "section:cleanup:safe",
    ]);
    expect(captureCleanupHold(ws("a", "brain", { indicator: "running" }), cleanupInput(workspaces))).toBeNull();
  });
});

describe("currentCleanupSection", () => {
  it("reads the workspace's section on current data, ignoring holds", () => {
    const workspaces = [ws("a", "brain"), ws("b", "brain", { indicator: "running" })];
    const data = cleanupInput(workspaces, { prs: { a: pr(), b: pr() } });
    expect(currentCleanupSection(key("a"), data)).toBe("safe");
    expect(currentCleanupSection(key("b"), data)).toBeNull();
    expect(currentCleanupSection(key("x"), data)).toBeNull();
    expect(currentCleanupSection(key("a"), cleanupInput(workspaces, { prs: { a: pr() }, gits: { a: git(true, 0) } }))).toBe(
      "holds",
    );
  });

  it("is null until the workspace's host has fully loaded", () => {
    const data = (loaded: (hostId: string) => boolean) =>
      cleanupInput([ws("a", "brain")], { prs: { a: pr() } }, { loaded });
    expect(currentCleanupSection(key("a"), data((host) => host === "mac"))).toBe("safe");
    expect(currentCleanupSection(key("a"), data((host) => host !== "mac"))).toBeNull();
  });

  it("is null while either family is in error", () => {
    const data = (health: FeedHealth) => cleanupInput([ws("a", "brain")], { prs: { a: pr() } }, { health });
    expect(currentCleanupSection(key("a"), data({ pr: true, git: false }))).toBeNull();
    expect(currentCleanupSection(key("a"), data({ pr: false, git: true }))).toBeNull();
  });

  it("is null for a pinned, archiving or live coordinator workspace", () => {
    const prs = { a: pr() };
    const one = (workspace: CleanWs) => currentCleanupSection(key("a"), cleanupInput([workspace], { prs }));
    expect(one(ws("a", "brain"))).toBe("safe");
    expect(one(ws("a", "brain", { pinnedAt: "2026-01-01T00:00:00.000Z" }))).toBeNull();
    expect(one(ws("a", "brain", { archiving: true }))).toBeNull();
    const coordinator = currentCleanupSection(
      key("a"),
      cleanupInput([ws("a", "brain"), ws("w", "brain", { indicator: "running", ...workerOf("aa") })], { prs }, {
        treeAgents: [treeAgent("aa", "a")],
      }),
    );
    expect(coordinator).toBeNull();
  });
});

describe("archivePressOk", () => {
  const nothing = { reasons: [], branchDeleted: false };
  const unknown = { reasons: ["git status unknown"], branchDeleted: false };

  it("re-checks Cleanup's button against its section, Ship's against Landed, a menu against its risk", () => {
    const data = cleanupInput([ws("a", "brain")], { prs: { a: pr() } });
    expect(archivePressOk({ from: "cleanup", section: "safe", shown: nothing }, key("a"), data)).toBe(true);
    expect(archivePressOk({ from: "cleanup", section: null, shown: nothing }, key("a"), data)).toBe(false);
    expect(archivePressOk({ from: "ship", shown: nothing }, key("a"), data)).toBe(true);
    expect(archivePressOk({ from: "menu", shown: unknown }, key("a"), data)).toBe(true);
    const open = cleanupInput([ws("a", "brain")], { prs: { a: pr({ state: "open" }) }, gits: { a: git(true, 0) } });
    expect(archivePressOk({ from: "ship", shown: nothing }, key("a"), open)).toBe(false);
    expect(archivePressOk({ from: "menu", shown: unknown }, key("a"), open)).toBe(false);
    expect(archivePressOk({ from: "menu", shown: { reasons: ["uncommitted changes"], branchDeleted: false } }, key("a"), open)).toBe(true);
  });

  it("refuses every press while the host reloads", () => {
    const data = cleanupInput([ws("a", "brain")], { prs: { a: pr() } }, { loaded: () => false });
    expect(archivePressOk({ from: "cleanup", section: "safe", shown: nothing }, key("a"), data)).toBe(false);
    expect(archivePressOk({ from: "ship", shown: nothing }, key("a"), data)).toBe(false);
    expect(archivePressOk({ from: "menu", shown: unknown }, key("a"), data)).toBe(false);
  });
});

describe("a workspace the feed doesn't know", () => {
  const can = ["safe", "deleted", "closed", "idle"].map((id) => `section:cleanup:${id}`);
  const archivable = (data: CleanupInput) => {
    const { sections } = cleanupSections(data, []);
    return [
      sections.filter((section) => can.includes(section.key)).flatMap((section) => section.children),
      currentCleanupSection(key("a"), data),
    ] as const;
  };

  it("never lands in a section that can go without git data, PR or not", () => {
    const cases: Record<string, PrInfo>[] = [{ a: pr() }, { a: pr({ state: "closed" }) }, {}];
    for (const prs of cases) {
      const [rows, current] = archivable(cleanupInput([ws("a", "brain")], { prs, gits: { a: null } }));
      expect(rows).toEqual([]);
      expect(current === null || current === "holds").toBe(true);
    }
  });
});

describe("cleanupArchiveOk", () => {
  const data = (fields: Partial<Parameters<typeof cleanupInput>[2]> = {}, gits: Record<string, GitInfo | null> = {}) =>
    cleanupInput([ws("a", "brain")], { prs: { a: pr() }, gits }, fields);
  const nothing = { reasons: [], branchDeleted: false };

  it("archives only while the row is still in the section it was pressed in", () => {
    expect(cleanupArchiveOk(key("a"), "safe", nothing, data())).toBe(true);
    expect(cleanupArchiveOk(key("a"), "closed", nothing, data())).toBe(false);
    expect(cleanupArchiveOk(key("a"), "safe", nothing, data({}, { a: git(true, 0) }))).toBe(false);
  });

  it("refuses without a section", () => {
    expect(cleanupArchiveOk(key("a"), null, nothing, data())).toBe(false);
  });

  it("refuses while the host reloads or a family is in error", () => {
    expect(cleanupArchiveOk(key("a"), "safe", nothing, data({ loaded: () => false }))).toBe(false);
    expect(cleanupArchiveOk(key("a"), "safe", nothing, data({ health: { pr: true, git: false } }))).toBe(false);
    expect(cleanupArchiveOk(key("a"), "safe", nothing, data({ health: { pr: false, git: true } }))).toBe(false);
  });

  it("refuses when branch deleted changed", () => {
    const deleted = data({}, { a: git(false, null, 2) });
    expect(cleanupArchiveOk(key("a"), "deleted", { reasons: [], branchDeleted: true }, deleted)).toBe(true);
    expect(cleanupArchiveOk(key("a"), "deleted", nothing, deleted)).toBe(false);
  });
});

describe("Archive all", () => {
  const three = [
    ws("a", "brain", { title: "Lime" }),
    ws("b", "brain", { title: "Plum" }),
    ws("c", "brain", { title: "Fig" }),
  ];
  const prs = { a: pr(), b: pr(), c: pr() };

  it("sits on Safe to archive with 2 or more rows", () => {
    const { sections } = cleanupSections(cleanupInput(three, { prs }), []);
    expect(find(sections, "safe")?.action).toEqual({
      id: "archiveAll",
      label: "Archive all 3",
      icon: null,
      kind: "default",
      workspaceKeys: [key("c"), key("a"), key("b")],
    });
    const single = cleanupSections(cleanupInput([three[0]!], { prs }), []);
    expect(find(single.sections, "safe")?.action).toBeUndefined();
  });

  it("takes Safe to archive rows and never a Merged, branch deleted one", () => {
    const data = cleanupInput(three, { prs, gits: { b: git(false, null, 2) } });
    const { sections } = cleanupSections(data, []);
    expect(titles(find(sections, "deleted"))).toEqual(["Plum"]);
    expect(archiveAllTargets(find(sections, "safe")!)).toEqual([key("c"), key("a")]);
    expect(archiveAllTargets(find(sections, "deleted")!)).toEqual([]);
  });

  it("never sits on another section", () => {
    const { sections } = cleanupSections(
      cleanupInput(three, { prs: { a: pr({ state: "closed" }), b: pr({ state: "closed" }), c: pr() }, gits: { c: git(false, null, 1) } }),
      [],
    );
    for (const section of sections) expect(section.action).toBeUndefined();
  });

  it("follows the search filter", () => {
    const data = cleanupInput(three, { prs });
    const { sections } = cleanupSections(data, []);
    const search = (query: string) =>
      restrictArchiveAll(searchSections(sections, query.split(" "), new Map(), data.index).sections);
    expect(find(search("brain"), "safe")?.action).toMatchObject({ label: "Archive all 3" });
    const one = find(search("lime"), "safe");
    expect(one?.children.map((node) => node.title)).toEqual(["Lime"]);
    const two = find(search("l"), "safe");
    expect(two?.action).toMatchObject({ label: "Archive all 2", workspaceKeys: [key("a"), key("b")] });
    expect(one?.action).toBeUndefined();
    // Unfiltered sections keep their identity.
    expect(restrictArchiveAll(sections)[0]).toBe(sections[0]);
  });
});

describe("cleanupStrip, notice and empty", () => {
  it("counts the four sections that can go against every listed row, and holds work", () => {
    const workspaces = [
      ws("a", "brain"),
      ws("b", "brain"),
      ws("c", "brain"),
      ws("d", "brain"),
      ws("e", "brain", { indicator: "running" }),
    ];
    const result = cleanupSections(
      cleanupInput(workspaces, {
        prs: { a: pr(), b: pr({ state: "closed" }), c: pr(), d: pr() },
        gits: { c: git(true, 0), d: git(false, null, 3) },
      }),
      [],
    );
    expect(cleanupStrip(result.sections)).toBe("3 of 4 open can go · 1 hold work");
    expect(cleanupStrip([])).toBe("0 of 0 open can go · 0 hold work");
  });

  it("counts M from the rows a search leaves", () => {
    const workspaces = [ws("a", "brain"), ws("b", "lookout"), ws("c", "lookout")];
    const data = cleanupInput(workspaces, {
      prs: { a: pr(), b: pr(), c: pr() },
      gits: { c: git(true, 0) },
    });
    const { sections } = cleanupSections(data, []);
    const searched = searchSections(sections, ["lookout"], new Map(), data.index).sections;
    expect(cleanupStrip(searched)).toBe("1 of 2 open can go · 1 hold work");
  });

  it("explains what's missing while a family is in error", () => {
    expect(cleanupNotice("pr")).toEqual({
      title: "Can’t tell what’s safe to archive",
      body: "Pull request status is unavailable. Check the workspace, then archive it from Folders.",
    });
    expect(cleanupNotice("git")).toEqual({
      title: "Can’t tell what’s safe to archive",
      body: "Git status is unavailable. Check the workspace, then archive it from Folders.",
    });
  });

  it("has an empty state without a body", () => {
    expect(cleanupEmpty(false)).toEqual({ title: "Nothing to clean up", body: null });
    expect(cleanupEmpty(true)).toEqual({ title: "No matches", body: null });
  });

  it("matches the reasons a row holds work", () => {
    const workspaces = [ws("a", "brain", { title: "Alpha" }), ws("b", "brain", { title: "Beta" })];
    const data = cleanupInput(workspaces, { prs: { a: pr(), b: pr() }, gits: { a: git(true, 0), b: git(null, 0) } });
    const result = cleanupSections(data, []);
    const search = (query: string) =>
      searchSections(result.sections, query.split(" "), new Map(), data.index, new Map(), result.searchText)
        .sections.flatMap((section) => section.children.map((node) => node.title));
    expect(search("uncommitted")).toEqual(["Alpha"]);
    expect(search("unknown")).toEqual(["Beta"]);
  });
});

describe("Cleanup node identity", () => {
  it("reuses unchanged rows and sections", () => {
    const build = (title: string) =>
      cleanupInput([ws("a", "brain", { title: "A" }), ws("b", "brain", { title })], { prs: { a: pr(), b: pr() } });
    const first = cleanupSections(build("B"), []);
    const same = cleanupSections(build("B"), [], first);
    expect(same.sections[0]).toBe(first.sections[0]);
    const renamed = cleanupSections(build("B2"), [], first);
    expect(renamed.sections[0]).not.toBe(first.sections[0]);
    expect(renamed.sections[0]?.children[0]).toBe(first.sections[0]?.children[0]);
  });
});

// ------------------------------------------------------------------ bulk archive

describe("runBulkArchive", () => {
  const targets = [
    { key: "a", name: "Alpha" },
    { key: "b", name: "Beta" },
    { key: "c", name: "Gamma" },
  ];

  it("archives one at a time, in list order", async () => {
    const calls: string[] = [];
    let running = 0;
    const outcome = await runBulkArchive(targets, {
      stillSafe: () => true,
      archive: async (key) => {
        running += 1;
        expect(running).toBe(1);
        calls.push(key);
        await Promise.resolve();
        running -= 1;
        return { error: null };
      },
    });
    expect(calls).toEqual(["a", "b", "c"]);
    expect(outcome).toEqual({ archived: 3, failed: [], skipped: 0, total: 3, stopped: false });
    expect(bulkArchiveToast(outcome)).toEqual({ message: "Archived 3 workspaces", error: false });
  });

  it("continues after a rejection and after a result with an error", async () => {
    const outcome = await runBulkArchive(targets, {
      stillSafe: () => true,
      archive: async (key) => {
        if (key === "a") throw new Error("connection lost");
        if (key === "b") return { error: "workspace is busy" };
        return { error: null };
      },
    });
    expect(outcome).toEqual({
      archived: 1,
      failed: [
        { name: "Alpha", error: "connection lost" },
        { name: "Beta", error: "workspace is busy" },
      ],
      skipped: 0,
      total: 3,
      stopped: false,
    });
    expect(bulkArchiveToast(outcome)).toEqual({
      message: "Archived 1 of 3. Couldn’t archive “Alpha”: connection lost and 1 more",
      error: true,
    });
  });

  it("re-checks each workspace when its turn comes and skips one that changed", async () => {
    const checked: string[] = [];
    const archived: string[] = [];
    const outcome = await runBulkArchive(targets, {
      stillSafe: (key) => {
        checked.push(key);
        return key !== "b";
      },
      archive: async (key) => {
        archived.push(key);
        return { error: null };
      },
    });
    expect(checked).toEqual(["a", "b", "c"]);
    expect(archived).toEqual(["a", "c"]);
    expect(outcome).toEqual({ archived: 2, failed: [], skipped: 1, total: 3, stopped: false });
    expect(bulkArchiveToast(outcome).message).toBe("Archived 2 workspaces. Skipped 1 that changed.");
  });

  const outcome = (fields: Partial<BulkOutcome>): BulkOutcome => ({
    archived: 0,
    failed: [],
    skipped: 0,
    total: 3,
    stopped: false,
    ...fields,
  });

  it("reports a single failure and skips together", () => {
    expect(
      bulkArchiveToast(outcome({ archived: 1, failed: [{ name: "Beta", error: "busy" }], skipped: 2 })).message,
    ).toBe("Archived 1 of 2. Couldn’t archive “Beta”: busy. Skipped 2 that changed.");
    expect(bulkArchiveToast(outcome({ archived: 1 })).message).toBe("Archived 1 workspace");
  });

  it("is an error toast when nothing was archived", () => {
    expect(bulkArchiveToast(outcome({ skipped: 2 }))).toEqual({
      message: "Archived 0 workspaces. Skipped 2 that changed.",
      error: true,
    });
    expect(bulkArchiveToast(outcome({ failed: [{ name: "Beta", error: "busy" }] })).error).toBe(true);
  });

  it("stops before the next workspace once told to, and says how far it got", async () => {
    let stop = false;
    const archived: string[] = [];
    const result = await runBulkArchive(targets, {
      stillSafe: () => true,
      stopped: () => stop,
      archive: async (key) => {
        archived.push(key);
        stop = true;
        return { error: null };
      },
    });
    expect(archived).toEqual(["a"]);
    expect(result).toEqual({ archived: 1, failed: [], skipped: 0, total: 3, stopped: true });
    expect(bulkArchiveToast(result)).toEqual({
      message: "Stopped after 1 of 3. Archived 1 workspace",
      error: false,
    });
  });

  it("checks nothing once stopped", async () => {
    const checked: string[] = [];
    const result = await runBulkArchive(targets, {
      stillSafe: (key) => {
        checked.push(key);
        return true;
      },
      stopped: () => true,
      archive: async () => ({ error: null }),
    });
    expect(checked).toEqual([]);
    expect(bulkArchiveToast(result)).toEqual({
      message: "Stopped after 0 of 3. Archived 0 workspaces",
      error: true,
    });
  });
});

// ------------------------------------------------------------------ kill

describe("killTargets", () => {
  it("takes every terminal, then running scripts' terminals not among them", () => {
    expect(
      killTargets(
        [terminal("t1"), terminal("t2")],
        [script("dev", true, "t2"), script("api", true, "t3"), script("db", false, "t4"), script("x", true)],
      ),
    ).toEqual([
      { terminalKey: terminal("t1").key, terminalId: "t1" },
      { terminalKey: terminal("t2").key, terminalId: "t2" },
      { terminalKey: null, terminalId: "t3" },
    ]);
  });

  it("takes only scripts' terminals without terminal data", () => {
    expect(killTargets([], [script("dev", true, "t3"), script("api", true, "t3")])).toEqual([
      { terminalKey: null, terminalId: "t3" },
    ]);
    expect(killTargets([], [])).toEqual([]);
  });
});

describe("runKills and killToast", () => {
  const targets = [
    { terminalKey: "k1", terminalId: "t1" },
    { terminalKey: null, terminalId: "t2" },
    { terminalKey: null, terminalId: "t3" },
  ];

  it("kills each and counts them", async () => {
    const calls: string[] = [];
    const outcome = await runKills(targets, async (target) => {
      calls.push(target.terminalId);
    });
    expect(calls).toEqual(["t1", "t2", "t3"]);
    expect(outcome).toEqual({ killed: 3, total: 3, error: null });
    expect(killToast(outcome)).toEqual({ message: "Killed 3 terminals", error: false });
    expect(killToast({ killed: 1, total: 1, error: null }).message).toBe("Killed 1 terminal");
  });

  it("continues after a failure and reports the first error", async () => {
    const outcome = await runKills(targets, async (target) => {
      if (target.terminalId !== "t2") throw new Error(`Failed to kill terminal ${target.terminalId}`);
    });
    expect(outcome).toEqual({ killed: 1, total: 3, error: "Failed to kill terminal t1" });
    expect(killToast(outcome)).toEqual({ message: "Killed 1 of 3 terminals. Failed to kill terminal t1", error: true });
  });

  it("says none died when every kill fails", () => {
    expect(killToast({ killed: 0, total: 2, error: "connection lost" })).toEqual({
      message: "Couldn’t kill terminals: connection lost",
      error: true,
    });
  });

  it("counts targets already gone as killed without calling", async () => {
    const calls: string[] = [];
    const outcome = await runKills(targets.slice(1), async (target) => {
      calls.push(target.terminalId);
    }, 1);
    expect(calls).toEqual(["t2", "t3"]);
    expect(outcome).toEqual({ killed: 3, total: 3, error: null });
  });

  it("says the workspace is gone when its host can't be found", () => {
    expect(killUnavailableToast()).toEqual({
      message: "Couldn’t kill terminals: the workspace isn’t available any more",
      error: true,
    });
  });
});

describe("liveKillTargets", () => {
  const young = ws("w", "docksnap", { createdAt: NOW - DAY });
  const pressed = [
    { terminalKey: terminal("t1").key, terminalId: "t1" },
    { terminalKey: terminal("t2").key, terminalId: "t2" },
    { terminalKey: null, terminalId: "t9" },
  ];

  it("keeps what's still alive and counts the rest as gone", () => {
    const data = cleanupInput([young], {
      gits: { w: git(false, 0, null, [script("dev", false, "t9")]) },
      terminals: { w: [terminal("t2")] },
    });
    expect(liveKillTargets(key("w"), pressed, data)).toEqual({ live: [pressed[1]], gone: 2 });
  });

  it("keeps a target it can't rule out: terminals unknown, or the git family in error", () => {
    const unknown = cleanupInput([young], { terminals: {} }, { terminalsKnown: [] });
    expect(liveKillTargets(key("w"), pressed.slice(0, 2), unknown)).toEqual({ live: pressed.slice(0, 2), gone: 0 });
    const gitDown = cleanupInput([young], { terminals: { w: [terminal("t1"), terminal("t2")] } }, {
      health: { pr: true, git: false },
    });
    expect(liveKillTargets(key("w"), pressed, gitDown)).toEqual({ live: pressed, gone: 0 });
  });
});

describe("archiveSkippedToast", () => {
  it("says a single archive didn't run because the row changed", () => {
    expect(archiveSkippedToast("Fix login")).toEqual({
      message: "Didn’t archive “Fix login”: it changed. Check it and try again.",
      error: true,
    });
  });
});
