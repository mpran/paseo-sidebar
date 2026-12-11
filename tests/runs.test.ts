import { describe, expect, it } from "vitest";
import type { AgentDetail } from "../shared/entities";
import type { GitInfo } from "../shared/git";
import type { FeedHealth, PrInfo } from "../shared/pr";
import { STATUS_PROMPT } from "../shared/prompts";
import { type QueueHold, lineText } from "../shared/queues";
import {
  type RunsInput,
  type RunsResult,
  captureRunsHold,
  coordinatorAgent,
  doneFoldKey,
  findRun,
  findRuns,
  flattenRuns,
  runArchivePlan,
  runArchiveStillOk,
  runBar,
  runBlockKey,
  runsEmpty,
  runsFoldsToOpen,
  runsFooter,
  runsSectionKey,
  runsSections,
  runsStrip,
} from "../shared/runs";
import type { QueueFields } from "../shared/entities";
import type { TreeRow, WorkspaceInfo, WorkspaceKind } from "../shared/tree";
import { type SectionNode, type ViewInput, searchSections } from "../shared/views";
import { HOUR, MIDNIGHT, agent, input, key, ws, workerOf } from "./fixtures";

const t = (hours: number) => MIDNIGHT + hours * HOUR;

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
const healthy: FeedHealth = { pr: true, git: true };

const detail = (id: string, workspace: string, fields: Partial<AgentDetail> = {}): AgentDetail => ({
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

function runsInput(
  workspaces: WorkspaceInfo[],
  treeAgents: ReturnType<typeof agent>[],
  options: {
    prs?: Record<string, PrInfo>;
    gits?: Record<string, GitInfo | null>;
    health?: FeedHealth;
    agents?: AgentDetail[];
    loaded?: (hostId: string) => boolean;
    kinds?: Record<string, WorkspaceKind>;
  } = {},
): RunsInput {
  const base = input(workspaces, treeAgents);
  const gits = new Map(workspaces.map((workspace) => [workspace.key, clean]));
  for (const [id, info] of Object.entries(options.gits ?? {}))
    if (info === null) gits.delete(key(id));
    else gits.set(key(id), info);
  return {
    ...base,
    prs: new Map(Object.entries(options.prs ?? {}).map(([id, info]) => [key(id), info])),
    gits,
    health: options.health ?? healthy,
    agents: options.agents ?? [],
    fields: new Map(
      workspaces.map((workspace): [string, QueueFields] => [
        workspace.key,
        { kind: options.kinds?.[JSON.parse(workspace.key)[1]] ?? "worktree", diffStat: null },
      ]),
    ),
    loaded: options.loaded ?? (() => true),
  };
}

/** Coordinator `r` (agent a-r) with workers; `w2` coordinates `s1` (agent a-w2). */
const coordinated = (indicators: Partial<Record<string, WorkspaceInfo["indicator"]>> = {}) => [
  ws("r", "docksnap", { title: "Rates run", indicator: indicators.r ?? "running", createdAt: t(1) }),
  ws("w1", "docksnap", { title: "Worker 1", indicator: indicators.w1 ?? "running", statusEnteredAt: t(3), ...workerOf("a-r") }),
  ws("w2", "lookout", { title: "Worker 2", indicator: indicators.w2 ?? "done", statusEnteredAt: t(2), ...workerOf("a-r") }),
  ws("s1", "lookout", { title: "Sub 1", indicator: indicators.s1 ?? "done", statusEnteredAt: t(2), ...workerOf("a-w2") }),
];
const coordinatorAgents = [agent("a-r", "r"), agent("a-w2", "w2")];

const section = (result: RunsResult, id: "active" | "gone" | "finished") =>
  result.sections.find((item) => item.key === runsSectionKey(id));
const titles = (node: SectionNode | undefined) => node?.children.map((row) => row.title) ?? [];
const header = (result: RunsResult, id: string) =>
  result.sections.flatMap((item) => item.children).find((node) => node.workspaceKey === key(id));

describe("findRuns", () => {
  it("roots a run at a listed workspace with workers and no resolved coordinator", () => {
    const view = input(coordinated(), coordinatorAgents);
    const { runs, gone, outside } = findRuns(view);
    expect(runs.map((run) => run.root.key)).toEqual([key("r")]);
    expect(runs[0]?.members.map((member) => member.key).sort()).toEqual(
      [key("s1"), key("w1"), key("w2")].sort(),
    );
    expect(gone).toEqual([]);
    expect(outside).toBe(0);
  });

  it("roots a run whose own coordinator doesn't resolve, and counts workspaces outside runs", () => {
    const view = input(
      [
        ws("r", "brain", workerOf("a-missing")),
        ws("w", "brain", workerOf("a-r")),
        ws("loose", "brain"),
      ],
      [agent("a-r", "r")],
    );
    const { runs, gone, outside } = findRuns(view);
    expect(runs.map((run) => run.root.key)).toEqual([key("r")]);
    expect(gone).toEqual([]);
    expect(outside).toBe(1);
  });

  it("lists a worker whose coordinator is gone and that has no workers of its own", () => {
    const view = input([ws("orphan", "brain", workerOf("a-missing")), ws("loose", "brain")]);
    const { runs, gone, outside } = findRuns(view);
    expect(runs).toEqual([]);
    expect(gone.map((item) => item.key)).toEqual([key("orphan")]);
    expect(outside).toBe(1);
  });

  it("treats a coordinator that is archiving as gone: its worker with workers roots a run, one without is gone", () => {
    const view = input(
      [
        ws("c", "brain", { archiving: true }),
        ws("g", "brain", workerOf("a-c")),
        ws("w", "brain", workerOf("a-g")),
        ws("h", "brain", workerOf("a-c")),
      ],
      [agent("a-c", "c"), agent("a-g", "g")],
    );
    const { runs, gone, outside } = findRuns(view);
    expect(runs.map((run) => run.root.key)).toEqual([key("g")]);
    expect(runs[0]?.members.map((member) => member.key)).toEqual([key("w")]);
    expect(gone.map((item) => item.key)).toEqual([key("h")]);
    expect(outside).toBe(0);
  });

  it("treats a coordinator cycle as unresolved, so neither side starts a run", () => {
    const view = input(
      [ws("a", "brain", workerOf("agent-b")), ws("b", "brain", workerOf("agent-a"))],
      [agent("agent-a", "a"), agent("agent-b", "b")],
    );
    const { runs, gone } = findRuns(view);
    expect(runs).toEqual([]);
    expect(gone.map((item) => item.key).sort()).toEqual([key("a"), key("b")].sort());
  });

  it("leaves archiving workspaces out", () => {
    const view = input(
      [ws("r", "brain"), ws("w", "brain", { ...workerOf("a-r"), archiving: true })],
      [agent("a-r", "r")],
    );
    expect(findRuns(view).runs).toEqual([]);
  });
});

describe("runBar", () => {
  it("has one segment per status in bar order, zero counts left out", () => {
    const bar = runBar(["done", "running", "waiting", "needs_input", "done", "attention", "failed", "running"]);
    expect(bar.segments).toEqual([
      { indicator: "needs_input", count: 1 },
      { indicator: "failed", count: 1 },
      { indicator: "attention", count: 1 },
      { indicator: "running", count: 2 },
      { indicator: "waiting", count: 1 },
      { indicator: "done", count: 2 },
    ]);
    expect(bar.summary).toBe("8 workers · 1 need you · 1 failed · 1 to review · 2 working · 1 waiting · 2 done");
  });

  it("omits zero parts and says 1 worker", () => {
    expect(runBar(["running"]).summary).toBe("1 worker · 1 working");
  });
});

describe("coordinatorAgent", () => {
  it("is the parent agent the direct workers name", () => {
    const view = input(coordinated(), coordinatorAgents);
    const run = findRuns(view).runs[0]!;
    const agents = [detail("a-r", "r"), detail("a-w2", "w2")];
    expect(coordinatorAgent(run, agents)?.key).toBe(key("a-r"));
  });

  it("picks the latest active agent when direct workers name different ones", () => {
    const view = input(
      [ws("r", "brain"), ws("w1", "brain", workerOf("a-old")), ws("w2", "brain", workerOf("a-new"))],
      [agent("a-old", "r"), agent("a-new", "r")],
    );
    const run = findRuns(view).runs[0]!;
    expect(
      coordinatorAgent(run, [
        detail("a-old", "r", { lastActivityAt: t(1) }),
        detail("a-new", "r", { lastActivityAt: t(2) }),
      ])?.key,
    ).toBe(key("a-new"));
    expect(coordinatorAgent(run, [])).toBeNull();
  });

  it("passes over a closed agent, even the newest", () => {
    const view = input(
      [ws("r", "brain"), ws("w1", "brain", workerOf("a-old")), ws("w2", "brain", workerOf("a-new"))],
      [agent("a-old", "r"), agent("a-new", "r")],
    );
    const run = findRuns(view).runs[0]!;
    const closed = detail("a-new", "r", { lastActivityAt: t(2), status: "closed" });
    expect(coordinatorAgent(run, [detail("a-old", "r", { lastActivityAt: t(1) }), closed])?.key).toBe(key("a-old"));
    expect(coordinatorAgent(run, [closed])).toBeNull();
  });
});

describe("runsSections", () => {
  const agents = [detail("a-r", "r", { status: "running" })];

  it("puts runs not every member done in Active, with the header's bar, summary and context", () => {
    const result = runsSections(runsInput(coordinated(), coordinatorAgents, { agents }), []);
    expect(result.sections.map((item) => item.key)).toEqual([runsSectionKey("active")]);
    const run = header(result, "r")!;
    expect(run.key).toBe(runBlockKey(key("r")));
    expect(run.queue?.bar?.segments).toEqual([
      { indicator: "running", count: 1 },
      { indicator: "done", count: 2 },
    ]);
    expect(run.queue?.line3).toEqual({ text: "3 workers · 1 working · 2 done", tone: "muted" });
    expect(lineText(run.queue!.line2)).toBe("Fivetro › WarehouseNow › docksnap");
    expect(run.queue?.strong).toBe(true);
    expect(run.queue?.fixed).toBe(true);
    expect(run.detail).toMatchObject({ since: t(1), sinceKind: "age" });
  });

  it("asks the coordinator agent for status through the composer", () => {
    const result = runsSections(runsInput(coordinated(), coordinatorAgents, { agents }), []);
    expect(header(result, "r")?.queue?.actions).toEqual([
      { id: "prompt", label: "Ask for status", icon: "Send", kind: "default", prompt: STATUS_PROMPT, agentKey: key("a-r") },
    ]);
  });

  it("offers Answer instead while the coordinator waits on you, and nothing without its agent", () => {
    const waiting = runsSections(
      runsInput(coordinated({ r: "needs_input" }), coordinatorAgents, { agents }),
      [],
    );
    expect(header(waiting, "r")?.queue?.actions).toEqual([
      { id: "answer", label: "Answer", icon: null, kind: "primary" },
    ]);
    const permission = runsSections(
      runsInput(coordinated(), coordinatorAgents, {
        agents: [detail("a-r", "r", { attentionReason: "permission" })],
      }),
      [],
    );
    expect(header(permission, "r")?.queue?.actions?.map((action) => action.id)).toEqual(["answer"]);
    const noAgent = runsSections(runsInput(coordinated(), coordinatorAgents), []);
    expect(header(noAgent, "r")?.queue?.actions).toEqual([]);
    const closed = runsSections(
      runsInput(coordinated(), coordinatorAgents, { agents: [detail("a-r", "r", { status: "closed" })] }),
      [],
    );
    expect(header(closed, "r")?.queue?.actions).toEqual([]);
  });

  it("orders workers needs input, failed, working, to review, then done; then oldest status", () => {
    const workspaces = [
      ws("r", "brain", { title: "R" }),
      ws("a", "brain", { title: "A", indicator: "attention", statusEnteredAt: t(1), ...workerOf("a-r") }),
      ws("b", "brain", { title: "B", indicator: "running", statusEnteredAt: t(5), ...workerOf("a-r") }),
      ws("c", "brain", { title: "C", indicator: "running", statusEnteredAt: t(2), ...workerOf("a-r") }),
      ws("d", "brain", { title: "D", indicator: "failed", statusEnteredAt: t(9), ...workerOf("a-r") }),
      ws("e", "brain", { title: "E", indicator: "needs_input", statusEnteredAt: t(9), ...workerOf("a-r") }),
      ws("f", "brain", { title: "F", indicator: "done", statusEnteredAt: t(0), ...workerOf("a-r") }),
    ];
    const result = runsSections(runsInput(workspaces, [agent("a-r", "r")]), []);
    expect(header(result, "r")?.workers.map((node) => node.title)).toEqual(["E", "D", "C", "B", "A", "F"]);
    expect([...result.done]).toEqual([`runs:worker:${key("f")}`]);
  });

  it("nests sub-workers under their worker and counts them on its line 2", () => {
    const result = runsSections(runsInput(coordinated(), coordinatorAgents, { prs: { w2: pr() } }), []);
    const w2 = header(result, "r")?.workers.find((node) => node.title === "Worker 2");
    expect(w2?.workers.map((node) => node.title)).toEqual(["Sub 1"]);
    expect(lineText(w2!.queue!.line2)).toBe("#412 lookout · 1 sub-worker");
  });

  it("gives each worker its action by status, else the time in its status", () => {
    const workspaces = [
      ws("r", "brain"),
      ws("n", "brain", { indicator: "needs_input", statusEnteredAt: t(1), ...workerOf("a-r") }),
      ws("f", "brain", { indicator: "failed", statusEnteredAt: t(1), ...workerOf("a-r") }),
      ws("a", "brain", { indicator: "attention", statusEnteredAt: t(1), ...workerOf("a-r") }),
      ws("w", "brain", { indicator: "running", statusEnteredAt: t(1), ...workerOf("a-r") }),
    ];
    const result = runsSections(
      runsInput(workspaces, [agent("a-r", "r")], {
        agents: [detail("agent-f", "f", { status: "error", attentionReason: "error" })],
      }),
      [],
    );
    const action = (id: string) => header(result, "r")?.workers.find((node) => node.workspaceKey === key(id));
    expect(action("n")?.queue?.action).toEqual({ id: "answer", label: "Answer", icon: null, kind: "primary" });
    expect(action("f")?.queue?.action).toEqual({
      id: "prompt",
      label: "Retry",
      icon: "RotateCw",
      kind: "primary",
      prompt: "Continue from where you stopped.",
      agentKey: key("agent-f"),
    });
    expect(action("a")?.queue?.action).toEqual({ id: "review", label: "Review", icon: null, kind: "default" });
    expect(action("w")?.queue?.action).toBeNull();
    expect(action("w")?.detail).toMatchObject({ since: t(1), sinceKind: "status" });
    expect(action("a")?.detail?.since).toBeNull();
  });

  it("offers no Retry for a failed worker without an agent", () => {
    const workspaces = [ws("r", "brain"), ws("f", "brain", { indicator: "failed", ...workerOf("a-r") })];
    const result = runsSections(runsInput(workspaces, [agent("a-r", "r")]), []);
    expect(header(result, "r")?.workers[0]?.queue?.action).toBeNull();
  });

  it("orders Active by the run's own status, then oldest created, then name", () => {
    const run = (id: string, indicator: WorkspaceInfo["indicator"], createdAt: number | null) => [
      ws(id, "brain", { title: id.toUpperCase(), indicator, createdAt }),
      ws(`${id}-w`, "brain", { indicator: "running", ...workerOf(`a-${id}`) }),
    ];
    const workspaces = [
      ...run("x", "running", t(1)),
      ...run("y", "needs_input", t(5)),
      ...run("z", "running", null),
      ...run("v", "failed", t(9)),
      ...run("u", "running", t(0)),
    ];
    const agents = ["x", "y", "z", "v", "u"].map((id) => agent(`a-${id}`, id));
    expect(titles(section(runsSections(runsInput(workspaces, agents), []), "active"))).toEqual([
      "Y",
      "V",
      "U",
      "X",
      "Z",
    ]);
  });

  it("moves a run whose coordinator and members are all done to Finished, newest activity first", () => {
    const run = (id: string, at: number) => [
      ws(id, "brain", { title: id.toUpperCase(), statusEnteredAt: t(0) }),
      ws(`${id}-w`, "brain", { statusEnteredAt: at, ...workerOf(`a-${id}`) }),
    ];
    const workspaces = [...run("x", t(1)), ...run("y", t(4)), ...run("z", t(2))];
    const agents = ["x", "y", "z"].map((id) => agent(`a-${id}`, id));
    const result = runsSections(runsInput(workspaces, agents), []);
    expect(result.sections.map((item) => item.key)).toEqual([runsSectionKey("finished")]);
    expect(titles(section(result, "finished"))).toEqual(["Y", "Z", "X"]);
    expect([...result.finished]).toEqual(
      expect.arrayContaining([runBlockKey(key("x")), runBlockKey(key("y")), runBlockKey(key("z"))]),
    );
  });

  it("lists coordinator-gone workspaces oldest first, with a Review action", () => {
    const workspaces = [
      ws("late", "brain", { title: "Late", indicator: "attention", statusEnteredAt: t(5), ...workerOf("gone") }),
      ws("early", "brain", { title: "Early", statusEnteredAt: t(1), ...workerOf("gone") }),
    ];
    const result = runsSections(runsInput(workspaces, [], { prs: { early: pr() } }), []);
    const gone = section(result, "gone")!;
    expect(gone).toMatchObject({ icon: "TriangleAlert", tone: "needs_input", tooltip: "The coordinator agent no longer resolves" });
    expect(titles(gone)).toEqual(["Early", "Late"]);
    expect(lineText(gone.children[0]!.queue!.line2)).toBe("#412 brainstorming");
    expect(gone.children[0]?.queue?.action).toEqual({ id: "review", label: "Review", icon: null, kind: "default" });
  });

  it("orders sections Active, Coordinator gone, Finished", () => {
    const workspaces = [
      ...coordinated(),
      ws("o", "brain", workerOf("gone")),
      ws("f", "brain"),
      ws("f-w", "brain", workerOf("a-f")),
    ];
    const result = runsSections(runsInput(workspaces, [...coordinatorAgents, agent("a-f", "f")]), []);
    expect(result.sections.map((item) => item.key)).toEqual(
      ["active", "gone", "finished"].map((id) => runsSectionKey(id as "active")),
    );
  });

  it("records merged workers while the PR family is healthy", () => {
    const options = { prs: { w2: pr({ state: "merged" }), s1: pr({ state: "open" }) } };
    expect([...runsSections(runsInput(coordinated(), coordinatorAgents, options), []).merged]).toEqual([key("w2")]);
    const broken = runsInput(coordinated(), coordinatorAgents, { ...options, health: { pr: false, git: true } });
    expect(runsSections(broken, []).merged.size).toBe(0);
  });

  it("gives rows the archive risk their row menu warns with", () => {
    const result = runsSections(
      runsInput(coordinated(), coordinatorAgents, { gits: { w1: git(true, 0) } }),
      [],
    );
    const w1 = header(result, "r")?.workers.find((node) => node.title === "Worker 1");
    expect(w1?.queue?.risk).toEqual({ reasons: ["uncommitted changes"], branchDeleted: false });
    const broken = runsSections(
      runsInput(coordinated(), coordinatorAgents, { health: { pr: true, git: false } }),
      [],
    );
    expect(header(broken, "r")?.queue?.risk).toBeUndefined();
  });

  it("keeps identical nodes from the previous result", () => {
    const data = runsInput(coordinated(), coordinatorAgents);
    const first = runsSections(data, []);
    const again = runsSections(data, [], first);
    expect(again.sections[0]).toBe(first.sections[0]);
  });
});

describe("Archive run", () => {
  const planFor = (data: RunsInput, id = "r") => {
    const run = findRun(key(id), data);
    return run && runArchivePlan(run, data);
  };
  const finished = () => [
    ws("r", "docksnap", { title: "Rates run", statusEnteredAt: t(1) }),
    ws("w1", "docksnap", { title: "Worker 1", statusEnteredAt: t(1), ...workerOf("a-r") }),
    ws("w2", "lookout", { title: "Worker 2", statusEnteredAt: t(2), ...workerOf("a-r") }),
    ws("s1", "lookout", { title: "Sub 1", statusEnteredAt: t(3), ...workerOf("a-w2") }),
  ];

  it("offers Archive run counting the run and every member", () => {
    const result = runsSections(runsInput(finished(), coordinatorAgents), []);
    expect(header(result, "r")?.queue?.actions).toEqual([
      { id: "archiveRun", label: "Archive run (4)", icon: "Archive", kind: "default", rootKey: key("r") },
    ]);
  });

  it("hides Archive run while the git or PR family is in error, or the host hasn't loaded", () => {
    for (const options of [
      { health: { pr: true, git: false } },
      { health: { pr: false, git: true } },
      { loaded: () => false },
    ]) {
      const result = runsSections(runsInput(finished(), coordinatorAgents, options), []);
      expect(header(result, "r")?.queue?.actions).toEqual([]);
    }
  });

  describe("a member on another host", () => {
    const remote = () => [
      ...finished(),
      { ...ws("x1", "brain", { title: "Remote", ...workerOf("a-r") }), key: JSON.stringify(["linux", "x1"]) },
    ];
    const macOnly = (hostId: string) => hostId === "mac";

    it("hides Archive run and has no plan while that host hasn't loaded", () => {
      const data = runsInput(remote(), coordinatorAgents, { loaded: macOnly });
      expect(header(runsSections(data, []), "r")?.queue?.actions).toEqual([]);
      expect(planFor(data)).toBeNull();
      expect(planFor(runsInput(remote(), coordinatorAgents))?.names).toContain("Remote");
    });

    it("refuses every target at confirm while that host isn't loaded", () => {
      const data = runsInput(remote(), coordinatorAgents, { loaded: macOnly });
      for (const id of ["r", "w1", "w2", "s1"]) expect(runArchiveStillOk(key(id), key("r"), data)).toBe(false);
    });
  });

  it("archives the run and its members, deepest first, and names them run first in tree order", () => {
    const plan = planFor(runsInput(finished(), coordinatorAgents))!;
    expect(plan.names).toEqual(["Rates run", "Worker 1", "Worker 2", "Sub 1"]);
    expect(plan.targets.map((target) => target.key)).toEqual([key("w1"), key("s1"), key("w2"), key("r")]);
    expect(plan).toMatchObject({ rootKey: key("r"), root: "Rates run", rootArchived: true, keptWork: [], keptPinned: [], keptMain: [] });
  });

  it("keeps pinned members and members that hold work or whose git status is unknown", () => {
    const workspaces = finished().map((item) =>
      item.key === key("w1") ? { ...item, pinnedAt: "2026-01-01T00:00:00.000Z" } : item,
    );
    const plan = planFor(runsInput(workspaces, coordinatorAgents, { gits: { w2: git(true, 0), s1: null } }))!;
    expect(plan.names).toEqual(["Rates run"]);
    expect(plan.keptWork).toEqual(["Worker 2", "Sub 1"]);
    expect(plan.keptPinned).toEqual(["Worker 1"]);
  });

  it("keeps a merged member whose remote branch is gone: commits after the merge can't be checked", () => {
    const plan = planFor(
      runsInput(finished(), coordinatorAgents, {
        prs: { w1: pr({ state: "merged" }) },
        gits: { w1: git(false, null, 3) },
      }),
    )!;
    expect(plan.keptWork).toEqual(["Worker 1"]);
  });

  it("has no plan, and refuses every target, while an unlisted agent under the run's agent is busy", () => {
    const under = (status: AgentDetail["status"]) =>
      runsInput(finished(), coordinatorAgents, {
        agents: [detail("a-r", "r"), detail("a-x", "elsewhere", { status, parentAgentKey: key("a-r") })],
      });
    for (const status of ["running", "initializing", "error"] as const) {
      expect(planFor(under(status))).toBeNull();
      expect(runArchiveStillOk(key("w1"), key("r"), under(status))).toBe(false);
    }
    for (const status of ["idle", "closed"] as const) {
      expect(planFor(under(status))).not.toBeNull();
      expect(runArchiveStillOk(key("w1"), key("r"), under(status))).toBe(true);
    }
  });

  it("still archives the workers of a kept sub-coordinator, which stay below the run", () => {
    const workspaces = finished().map((item) => (item.key === key("w2") ? { ...item, pinnedAt: "x" } : item));
    const data = runsInput(workspaces, coordinatorAgents);
    const plan = planFor(data)!;
    expect(plan.names).toEqual(["Rates run", "Worker 1", "Sub 1"]);
    expect(plan.keptPinned).toEqual(["Worker 2"]);
    expect(plan.targets.map((target) => target.key)).toEqual([key("w1"), key("s1"), key("r")]);
    expect(runArchiveStillOk(key("s1"), key("r"), data)).toBe(true);
    expect(runArchiveStillOk(key("w2"), key("r"), data)).toBe(false);
  });

  it("keeps main checkouts, and refuses them at confirm", () => {
    const data = runsInput(finished(), coordinatorAgents, { kinds: { w1: "local_checkout", s1: "checkout" } });
    const plan = planFor(data)!;
    expect(plan.names).toEqual(["Rates run", "Worker 2"]);
    expect(plan.keptMain).toEqual(["Worker 1", "Sub 1"]);
    expect(plan.targets.map((target) => target.key)).toEqual([key("w2"), key("r")]);
    expect(runArchiveStillOk(key("w1"), key("r"), data)).toBe(false);
    expect(runArchiveStillOk(key("w2"), key("r"), data)).toBe(true);
  });

  it("keeps the run itself on the same terms", () => {
    const plan = planFor(runsInput(finished(), coordinatorAgents, { gits: { r: git(false, 2) } }))!;
    expect(plan.rootArchived).toBe(false);
    expect(plan.names).toEqual(["Worker 1", "Worker 2", "Sub 1"]);
    expect(plan.keptWork).toEqual(["Rates run"]);
  });

  it("hides Archive run when every member is kept", () => {
    const result = runsSections(
      runsInput(finished(), coordinatorAgents, { gits: { r: null, w1: null, w2: null, s1: null } }),
      [],
    );
    expect(header(result, "r")?.queue?.actions).toEqual([]);
  });

  it("has no plan for a run that isn't finished, or before the feed is ready", () => {
    const busy = finished().map((item) => (item.key === key("s1") ? { ...item, indicator: "running" as const } : item));
    expect(planFor(runsInput(busy, coordinatorAgents))).toBeNull();
    expect(planFor(runsInput(finished(), coordinatorAgents, { loaded: () => false }))).toBeNull();
    expect(planFor(runsInput(finished(), coordinatorAgents), "w1")).toBeNull();
  });

  describe("runArchiveStillOk", () => {
    const ok = (data: RunsInput, id: string) => runArchiveStillOk(key(id), key("r"), data);

    it("passes a member still done, unpinned, in the run, holding nothing, on a loaded feed", () => {
      const data = runsInput(finished(), coordinatorAgents);
      for (const id of ["r", "w1", "w2", "s1"]) expect(ok(data, id)).toBe(true);
    });

    it("refuses once the member changed: working, pinned, holding work, or gone", () => {
      const change = (id: string, fields: Partial<WorkspaceInfo>) =>
        finished().map((item) => (item.key === key(id) ? { ...item, ...fields } : item));
      expect(ok(runsInput(change("w1", { indicator: "running" }), coordinatorAgents), "w1")).toBe(false);
      expect(ok(runsInput(change("w1", { pinnedAt: "x" }), coordinatorAgents), "w1")).toBe(false);
      expect(ok(runsInput(finished(), coordinatorAgents, { gits: { w1: git(true, 0) } }), "w1")).toBe(false);
      expect(ok(runsInput(finished(), coordinatorAgents, { gits: { w1: null } }), "w1")).toBe(false);
      expect(ok(runsInput(finished().filter((item) => item.key !== key("w1")), coordinatorAgents), "w1")).toBe(false);
    });

    it("refuses a workspace that left the run, or one with a worker below it that isn't done", () => {
      const moved = finished().map((item) => (item.key === key("w1") ? { ...item, parentAgentKey: null } : item));
      expect(ok(runsInput(moved, coordinatorAgents), "w1")).toBe(false);
      const spawned = [...finished(), ws("new", "brain", { indicator: "running", ...workerOf("a-w2") })];
      expect(ok(runsInput(spawned, coordinatorAgents), "w2")).toBe(false);
      expect(ok(runsInput(spawned, coordinatorAgents), "r")).toBe(false);
    });

    it("refuses while the feed isn't loaded or healthy", () => {
      expect(ok(runsInput(finished(), coordinatorAgents, { loaded: () => false }), "w1")).toBe(false);
      expect(ok(runsInput(finished(), coordinatorAgents, { health: { pr: true, git: false } }), "w1")).toBe(false);
    });

    it("refuses a worker once the coordinator is working again", () => {
      const working = finished().map((item) => (item.key === key("r") ? { ...item, indicator: "running" as const } : item));
      for (const id of ["r", "w1", "w2", "s1"]) expect(ok(runsInput(working, coordinatorAgents), id)).toBe(false);
    });

    it("refuses every target once the run is no longer finished: a worker busy anywhere, or the run gone", () => {
      const busy = finished().map((item) => (item.key === key("s1") ? { ...item, indicator: "running" as const } : item));
      expect(ok(runsInput(busy, coordinatorAgents), "w1")).toBe(false);
      const unlisted = finished().filter((item) => item.key !== key("r"));
      expect(ok(runsInput(unlisted, coordinatorAgents), "w1")).toBe(false);
    });

    it("still passes the run last, once its members are archiving", () => {
      const archiving = finished().map((item) => (item.key === key("r") ? item : { ...item, archiving: true }));
      expect(ok(runsInput(archiving, coordinatorAgents), "r")).toBe(true);
    });
  });
});

describe("Runs holds", () => {
  const opened = (data: RunsInput, id: string) => captureRunsHold(data.workspaces.find((item) => item.key === key(id))!, data);

  it("captures a run root, a worker and a coordinator-gone row", () => {
    const data = runsInput([...coordinated({ w1: "attention" }), ws("o", "brain", { statusEnteredAt: t(4), ...workerOf("gone") })], coordinatorAgents);
    expect(opened(data, "r")).toMatchObject({ workspaceKey: key("r"), mode: "runs", section: "active", indicator: "running" });
    expect(opened(data, "w1")).toEqual({ workspaceKey: key("w1"), mode: "runs", section: "worker", activity: t(3), indicator: "attention" });
    expect(opened(data, "o")).toMatchObject({ section: "gone", activity: t(4) });
    expect(opened(runsInput([ws("loose", "brain")], []), "loose")).toBeNull();
  });

  it("keeps an opened worker in its place and the run in Active after a read marks it done", () => {
    const before = runsInput(coordinated({ w1: "attention" }), coordinatorAgents);
    const hold = opened(before, "w1")!;
    const after = runsInput(coordinated({ w1: "done", r: "done" }), coordinatorAgents);
    const result = runsSections(after, [hold]);
    expect(section(result, "active")).toBeDefined();
    expect(section(result, "finished")).toBeUndefined();
    const run = header(result, "r")!;
    expect(run.workers[0]?.title).toBe("Worker 1");
    expect(run.workers[0]?.indicator).toBe("done");
    expect(result.done.has(`runs:worker:${key("w1")}`)).toBe(false);
    // Its action follows the live status: nothing to review any more, so the time shows.
    expect(run.workers[0]?.queue?.action).toBeNull();
    // The run is finished on live data, so it offers Archive run.
    expect(run.queue?.actions?.map((action) => action.id)).toEqual(["archiveRun"]);
  });

  it("ignores holds for another mode", () => {
    const hold: QueueHold = { workspaceKey: key("w1"), mode: "ship", section: "worker", activity: null, indicator: "attention" };
    const result = runsSections(runsInput(coordinated({ w1: "done", r: "done" }), coordinatorAgents), [hold]);
    expect(section(result, "finished")).toBeDefined();
  });
});

describe("flattenRuns", () => {
  const shape = (rows: TreeRow[]) =>
    rows.map((row) => [row.kind, row.kind === "section" ? row.node.label : row.kind === "workspace" ? row.node.title : "", row.depth]);
  const many = () => [
    ws("r", "brain", { title: "R", indicator: "running" }),
    ws("a", "brain", { title: "A", indicator: "running", ...workerOf("a-r") }),
    ws("b", "brain", { title: "B", statusEnteredAt: t(1), ...workerOf("a-r") }),
    ws("c", "brain", { title: "C", statusEnteredAt: t(2), ...workerOf("a-r") }),
  ];

  it("folds done workers into one collapsed row below the others", () => {
    const result = runsSections(runsInput(many(), [agent("a-r", "r")], { prs: { b: pr({ state: "merged" }) } }), []);
    const rows = flattenRuns(result.sections, (rowKey) => !rowKey.startsWith("section:runs:done:"), result);
    expect(shape(rows)).toEqual([
      ["section", "Active", 0],
      ["workspace", "R", 1],
      ["workspace", "A", 2],
      ["section", "2 done · 1 merged", 2],
    ]);
    const fold = rows.at(-1)!;
    expect(fold).toMatchObject({ key: doneFoldKey(key("r")), expandable: true, expanded: false, guides: [1] });
    expect(fold.kind === "section" && fold.node.fold).toBe(true);
  });

  it("shows the done workers under an open fold, and leaves out merged while PR data is down", () => {
    const result = runsSections(runsInput(many(), [agent("a-r", "r")], { health: { pr: false, git: true } }), []);
    const rows = flattenRuns(result.sections, () => true, result);
    expect(shape(rows).slice(3)).toEqual([
      ["section", "2 done", 2],
      ["workspace", "B", 2],
      ["workspace", "C", 2],
    ]);
  });

  it("shows done workers unfolded when every worker is done", () => {
    const workspaces = [ws("r", "brain", { title: "R", indicator: "running" }), ws("b", "brain", { title: "B", ...workerOf("a-r") })];
    const result = runsSections(runsInput(workspaces, [agent("a-r", "r")]), []);
    expect(shape(flattenRuns(result.sections, () => true, result))).toEqual([
      ["section", "Active", 0],
      ["workspace", "R", 1],
      ["workspace", "B", 2],
    ]);
  });

  it("folds a done worker with its done sub-workers, nested a level deeper", () => {
    const result = runsSections(runsInput(coordinated(), coordinatorAgents), []);
    const folded = flattenRuns(result.sections, (rowKey) => !rowKey.startsWith("section:runs:done:"), result);
    expect(shape(folded)).toEqual([
      ["section", "Active", 0],
      ["workspace", "Rates run", 1],
      ["workspace", "Worker 1", 2],
      ["section", "1 done", 2],
    ]);
    const all = flattenRuns(result.sections, () => true, result);
    expect(shape(all).slice(3)).toEqual([
      ["section", "1 done", 2],
      ["workspace", "Worker 2", 2],
      ["workspace", "Sub 1", 3],
    ]);
    expect(all.at(-1)?.guides).toEqual([1, 2]);
  });

  it("never folds a done worker whose sub-workers are still busy", () => {
    const result = runsSections(runsInput(coordinated({ s1: "running" }), coordinatorAgents), []);
    expect(shape(flattenRuns(result.sections, () => true, result))).toEqual([
      ["section", "Active", 0],
      ["workspace", "Rates run", 1],
      ["workspace", "Worker 1", 2],
      ["workspace", "Worker 2", 2],
      ["workspace", "Sub 1", 3],
    ]);
  });

  it("hides a collapsed run's rows", () => {
    const result = runsSections(runsInput(coordinated(), coordinatorAgents), []);
    const closed = flattenRuns(result.sections, (rowKey) => rowKey !== runBlockKey(key("r")), result);
    expect(shape(closed)).toEqual([
      ["section", "Active", 0],
      ["workspace", "Rates run", 1],
    ]);
    expect(closed[1]).toMatchObject({ expandable: true, expanded: false });
  });

  it("reuses rows whose node and place are unchanged", () => {
    const result = runsSections(runsInput(many(), [agent("a-r", "r")]), []);
    const first = flattenRuns(result.sections, () => true, result);
    const again = flattenRuns(result.sections, () => true, result, first);
    expect(again.every((row, index) => row === first[index])).toBe(true);
  });
});

describe("Runs search", () => {
  const data = () => runsInput([...coordinated({ s1: "running" }), ws("o", "brain", { title: "Orphan", ...workerOf("gone") })], coordinatorAgents);
  const search = (terms: string[], view: ViewInput = data()) => {
    const result = runsSections(data(), []);
    return searchSections(result.sections, terms, new Map(), view.index, new Map(), new Map(), { wholeRuns: true });
  };

  it("shows the whole run when the coordinator matches", () => {
    const found = search(["rates"]);
    const run = found.sections[0]?.children[0];
    expect(run?.workers.map((node) => node.title)).toEqual(["Worker 1", "Worker 2"]);
    expect(run?.workers[1]?.workers.map((node) => node.title)).toEqual(["Sub 1"]);
    expect(found.expanded?.has(runBlockKey(key("r")))).toBe(true);
  });

  it("shows a matching member with the workers between it and the coordinator", () => {
    const found = search(["sub"]);
    const run = found.sections[0]?.children[0];
    expect(run?.workers.map((node) => node.title)).toEqual(["Worker 2"]);
    expect(run?.workers[0]?.workers.map((node) => node.title)).toEqual(["Sub 1"]);
  });

  it("opens the fold of a matching done worker", () => {
    const result = runsSections(runsInput(coordinated(), coordinatorAgents), []);
    const found = searchSections(result.sections, ["worker", "2"], new Map(), input([]).index, new Map(), new Map(), { wholeRuns: true });
    expect(runsFoldsToOpen(found.sections, found.matches, result.done)).toEqual([doneFoldKey(key("r"))]);
  });

  it("opens the fold of a done worker whose done sub-worker matches", () => {
    const result = runsSections(runsInput(coordinated(), coordinatorAgents), []);
    const found = searchSections(result.sections, ["sub"], new Map(), input([]).index, new Map(), new Map(), { wholeRuns: true });
    expect(runsFoldsToOpen(found.sections, found.matches, result.done)).toContain(doneFoldKey(key("r")));
  });
});

describe("Runs strip, footer and empty state", () => {
  it("counts active and finished runs", () => {
    const workspaces = [...coordinated(), ws("f", "brain"), ws("f-w", "brain", workerOf("a-f"))];
    const result = runsSections(runsInput(workspaces, [...coordinatorAgents, agent("a-f", "f")]), []);
    expect(runsStrip(result.sections)).toBe("1 run active · 1 finished");
    expect(runsStrip([])).toBe("0 runs active · 0 finished");
  });

  it("counts workspaces outside any run", () => {
    expect(runsFooter(1)).toBe("1 workspace outside any run. See All open.");
    expect(runsFooter(4)).toBe("4 workspaces outside any run. See All open.");
    const result = runsSections(runsInput([...coordinated(), ws("x", "brain"), ws("o", "brain", workerOf("gone"))], coordinatorAgents), []);
    expect(result.outside).toBe(1);
  });

  it("says there are no runs, or no matches", () => {
    expect(runsEmpty(false)).toEqual({ title: "No coordinator runs", body: null });
    expect(runsEmpty(true)).toEqual({ title: "No matches", body: null });
  });
});
