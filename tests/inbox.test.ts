import { describe, expect, it } from "vitest";
import type { AgentFeedEntry, PermissionRequest } from "../shared/agent-feed";
import type { AgentDetail } from "../shared/entities";
import {
  type InboxInput,
  type InboxResult,
  answerTarget,
  inboxEmpty,
  inboxFooter,
  inboxSectionKey,
  inboxSections,
  inboxStrip,
  waitTime,
} from "../shared/inbox";
import type { GitInfo } from "../shared/git";
import type { FeedHealth, PrInfo } from "../shared/pr";
import { RETRY_PROMPT } from "../shared/prompts";
import { type SectionNode, searchSections, startsCollapsed } from "../shared/views";
import { HOUR, MIN, NOW, agent as coordinatorAgent, input, key, workerOf, ws } from "./fixtures";

const detail = (id: string, workspace: string, fields: Partial<AgentDetail> = {}): AgentDetail => ({
  key: key(id),
  workspaceKey: key(workspace),
  status: "idle",
  requiresAttention: false,
  attentionReason: null,
  lastActivityAt: null,
  createdAt: null,
  currentModeId: null,
  background: false,
  parentAgentKey: null,
  title: null,
  ...fields,
});

const req = (id: string, fields: Partial<PermissionRequest> = {}): PermissionRequest => ({
  id,
  name: "Bash",
  kind: "tool",
  title: null,
  description: null,
  input: null,
  actions: null,
  metadata: null,
  ...fields,
});

const entry = (workspace: string, requests: PermissionRequest[], fields: Partial<AgentFeedEntry> = {}): AgentFeedEntry => ({
  workspaceKey: key(workspace),
  requests,
  lastError: null,
  attentionAt: null,
  ...fields,
});

function build(
  workspaces: ReturnType<typeof ws>[],
  options: {
    agents?: AgentDetail[];
    feed?: Record<string, AgentFeedEntry> | null;
    ready?: boolean;
    prs?: Record<string, PrInfo>;
    gits?: Record<string, GitInfo>;
    health?: FeedHealth;
    parents?: ReturnType<typeof coordinatorAgent>[];
    answered?: string[];
  } = {},
): InboxInput {
  const base = input(workspaces, options.parents ?? []);
  return {
    ...base,
    prs: new Map(Object.entries(options.prs ?? {}).map(([id, pr]) => [key(id), pr])),
    gits: new Map(Object.entries(options.gits ?? {}).map(([id, git]) => [key(id), git])),
    health: options.health ?? { pr: true, git: true },
    agents: options.agents ?? [],
    feed:
      options.feed === null
        ? null
        : new Map(Object.entries(options.feed ?? {}).map(([id, value]) => [key(id), value])),
    ready: options.ready ?? true,
    answered: new Set((options.answered ?? []).map(key)),
  };
}

const find = (sections: readonly SectionNode[], id: string) =>
  sections.find((section) => section.key === inboxSectionKey(id as never));
const titles = (section: SectionNode | undefined) => section?.children.map((node) => node.queue?.title ?? node.title);

describe("Inbox sections", () => {
  it("lists Requests, Failed, Asked in chat and Finished, unread in order, empty ones hidden", () => {
    const result = inboxSections(
      build(
        [
          ws("asks", "brain", { indicator: "needs_input", statusEnteredAt: NOW - HOUR }),
          ws("chat", "brain", { indicator: "needs_input", statusEnteredAt: NOW - 2 * HOUR }),
          ws("broke", "brain", { indicator: "failed", statusEnteredAt: NOW - HOUR }),
          ws("fin", "brain", { indicator: "attention", statusEnteredAt: NOW - HOUR }),
          ws("busy", "brain", { indicator: "running" }),
        ],
        { agents: [detail("a1", "asks")], feed: { a1: entry("asks", [req("r1")]) } },
      ),
    );
    expect(result.sections.map((section) => [section.key, section.label, section.icon, section.tone])).toEqual([
      ["section:inbox:requests", "Requests", "CircleAlert", "needs_input"],
      ["section:inbox:failed", "Failed", "CircleX", "failed"],
      ["section:inbox:chat", "Asked in chat", "MessageSquare", "needs_input"],
      ["section:inbox:finished", "Finished, unread", "CircleCheck", "attention"],
    ]);
    expect(titles(find(result.sections, "chat"))).toEqual(["chat"]);
    expect(result.loading).toBe(false);
    expect(result.degraded).toBe(false);
    expect(startsCollapsed("section:inbox:finished")).toBe(true);
    expect(startsCollapsed("section:inbox:requests")).toBe(false);
  });

  it("orders requests by oldest wait, then request order within the agent, then agent key", () => {
    const result = inboxSections(
      build(
        [
          ws("w1", "brain", { indicator: "needs_input", statusEnteredAt: NOW - 3 * HOUR }),
          ws("w2", "brain", { indicator: "needs_input", statusEnteredAt: NOW - HOUR }),
          ws("w3", "brain", { indicator: "needs_input", statusEnteredAt: null }),
        ],
        {
          agents: [detail("b", "w1"), detail("a", "w2"), detail("c", "w2"), detail("d", "w3")],
          feed: {
            b: entry("w1", [req("b1", { title: "b1" }), req("b2", { title: "b2" })], { attentionAt: NOW - 10 * MIN }),
            a: entry("w2", [req("a1", { title: "a1" })], { attentionAt: NOW - 10 * MIN }),
            c: entry("w2", [req("c1", { title: "c1" })]),
            d: entry("w3", [req("d1", { title: "d1" })]),
          },
        },
      ),
    );
    expect(titles(find(result.sections, "requests"))).toEqual([
      "Bash: c1",
      "Bash: a1",
      "Bash: b1",
      "Bash: b2",
      "Bash: d1",
    ]);
  });

  it("keeps an agent's requests together on an equal wait: agent key, then request order", () => {
    const result = inboxSections(
      build([ws("w1", "brain", { indicator: "needs_input" }), ws("w2", "brain", { indicator: "needs_input" })], {
        agents: [detail("y", "w1"), detail("x", "w2")],
        feed: {
          y: entry("w1", [req("y1", { title: "y1" }), req("y2", { title: "y2" })], { attentionAt: NOW - MIN }),
          x: entry("w2", [req("x1", { title: "x1" }), req("x2", { title: "x2" })], { attentionAt: NOW - MIN }),
        },
      }),
    );
    expect(titles(find(result.sections, "requests"))).toEqual(["Bash: x1", "Bash: x2", "Bash: y1", "Bash: y2"]);
  });

  it("takes the wait from the agent's attention time, else the workspace's status time", () => {
    const workspace = ws("w", "brain", { statusEnteredAt: NOW - HOUR });
    expect(waitTime(entry("w", [], { attentionAt: NOW - MIN }), workspace)).toBe(NOW - MIN);
    expect(waitTime(entry("w", []), workspace)).toBe(NOW - HOUR);
    expect(waitTime(null, workspace)).toBe(NOW - HOUR);
  });

  it("builds a request row: kind icon, title, plan chip, workspace and project, excerpt, buttons, wait", () => {
    const result = inboxSections(
      build([ws("w", "docksnap", { title: "Rates", indicator: "needs_input", statusEnteredAt: NOW - HOUR })], {
        agents: [detail("a", "w", { currentModeId: "plan" })],
        feed: { a: entry("w", [req("r1", { title: "Run tests", description: "npm test" })], { attentionAt: NOW - MIN }) },
      }),
    );
    const row = find(result.sections, "requests")?.children[0];
    expect(row?.key).toBe(`section:inbox:requests/${key("a")}/r1`);
    expect(row?.title).toBe("Rates");
    expect(row?.workspaceKey).toBe(key("w"));
    expect(row?.detail?.since).toBe(NOW - MIN);
    expect(row?.queue).toMatchObject({
      title: "Bash: Run tests",
      lead: { icon: "Terminal", tone: "needs_input" },
      chip: "plan",
      line2: [
        { kind: "text", text: "Rates" },
        { kind: "separator" },
        { kind: "text", text: "docksnap" },
      ],
      excerpt: { text: "npm test", mono: true, tone: null },
      opensAgent: key("a"),
      fixed: true,
      action: null,
    });
    expect(row?.queue?.actions?.map((action) => [action.id, action.label, action.kind])).toEqual([
      ["respond", "Allow", "primary"],
      ["respond", "Deny", "default"],
    ]);
    expect(row?.queue?.actions?.[1]).toMatchObject({
      agentKey: key("a"),
      requestId: "r1",
      response: { behavior: "deny", selectedActionId: "reject", message: "Denied by user" },
    });
  });

  it("opens the agent for a plan, with no chip outside plan mode", () => {
    const result = inboxSections(
      build([ws("w", "brain", { indicator: "needs_input" })], {
        agents: [detail("a", "w")],
        feed: { a: entry("w", [req("r1", { kind: "plan", description: "1. Do it" })]) },
      }),
    );
    const row = find(result.sections, "requests")?.children[0];
    expect(row?.queue?.chip).toBeUndefined();
    expect(row?.queue?.actions).toEqual([
      { id: "openAgent", label: "Open plan", icon: null, kind: "primary", agentKey: key("a") },
    ]);
    expect(row?.queue?.excerpt).toEqual({ text: "1. Do it", mono: false, tone: null });
  });

  it("leaves out background agents, agents without a snapshot and workspaces not listed", () => {
    const result = inboxSections(
      build(
        [
          ws("w", "brain", { indicator: "needs_input" }),
          ws("gone", "brain", { indicator: "needs_input", archiving: true }),
        ],
        {
          agents: [detail("bg", "w", { background: true }), detail("g", "gone")],
          feed: {
            bg: entry("w", [req("r1")]),
            ghost: entry("w", [req("r2")]),
            g: entry("gone", [req("r3")]),
          },
        },
      ),
    );
    expect(find(result.sections, "requests")).toBeUndefined();
    expect(titles(find(result.sections, "chat"))).toEqual(["w"]);
  });

  it("shows request rows and a Failed row for one workspace at once", () => {
    const result = inboxSections(
      build([ws("w", "brain", { indicator: "failed" })], {
        agents: [detail("a", "w")],
        feed: { a: entry("w", [req("r1")]) },
      }),
    );
    expect(find(result.sections, "requests")?.count).toBe(1);
    expect(find(result.sections, "failed")?.count).toBe(1);
  });

  it("orders Failed, Asked in chat and Finished by oldest status time, then workspace key", () => {
    const at = NOW - HOUR;
    const result = inboxSections(
      build([
        ws("f2", "brain", { indicator: "failed", statusEnteredAt: at }),
        ws("f1", "brain", { indicator: "failed", statusEnteredAt: at }),
        ws("f0", "brain", { indicator: "failed", statusEnteredAt: at - HOUR }),
        ws("d2", "brain", { indicator: "attention", statusEnteredAt: at }),
        ws("d1", "brain", { indicator: "attention", statusEnteredAt: at + MIN }),
      ]),
    );
    expect(titles(find(result.sections, "failed"))).toEqual(["f0", "f1", "f2"]);
    expect(titles(find(result.sections, "finished"))).toEqual(["d2", "d1"]);
  });

  it("builds a Failed row with the failed agent's error, Retry to it and Open", () => {
    const result = inboxSections(
      build([ws("w", "docksnap", { indicator: "failed", statusEnteredAt: NOW - HOUR })], {
        agents: [
          detail("ok", "w", { lastActivityAt: NOW }),
          detail("bad", "w", { status: "error", lastActivityAt: NOW - HOUR }),
        ],
        feed: { ok: entry("w", [], { lastError: "not me" }), bad: entry("w", [], { lastError: "Out of tokens" }) },
      }),
    );
    const row = find(result.sections, "failed")?.children[0];
    expect(row?.detail?.since).toBe(NOW - HOUR);
    expect(row?.queue).toMatchObject({
      line2: [{ kind: "text", text: "Fivetro › WarehouseNow › docksnap" }],
      excerpt: { text: "Out of tokens", mono: false, tone: "danger" },
      action: null,
    });
    expect(row?.queue?.actions).toEqual([
      { id: "prompt", label: "Retry", icon: "RotateCw", kind: "primary", prompt: RETRY_PROMPT, agentKey: key("bad") },
      { id: "review", label: "Open", icon: null, kind: "ghost" },
    ]);
  });

  it("says the agent stopped with an error without one, and offers no Retry to an agent with a request", () => {
    const result = inboxSections(
      build([ws("w", "brain", { indicator: "failed" })], {
        agents: [detail("bad", "w", { status: "error" })],
        feed: { bad: entry("w", [req("r1")]) },
      }),
    );
    const row = find(result.sections, "failed")?.children[0];
    expect(row?.queue?.excerpt?.text).toBe("Agent stopped with an error");
    expect(row?.queue?.actions?.map((action) => action.label)).toEqual(["Open"]);
  });

  it("offers no Retry without an agent", () => {
    const result = inboxSections(build([ws("w", "brain", { indicator: "failed" })]));
    expect(find(result.sections, "failed")?.children[0]?.queue?.actions?.map((a) => a.label)).toEqual(["Open"]);
  });

  it("builds an Asked in chat row that opens the agent wanting attention, else the workspace", () => {
    const result = inboxSections(
      build(
        [
          ws("w1", "brain", { indicator: "needs_input" }),
          ws("w2", "brain", { indicator: "needs_input" }),
        ],
        {
          agents: [detail("quiet", "w1"), detail("asking", "w1", { requiresAttention: true })],
          feed: {},
        },
      ),
    );
    const [first, second] = find(result.sections, "chat")?.children ?? [];
    expect(first?.queue).toMatchObject({
      line2: [{ kind: "text", text: "brainstorming" }],
      line3: { text: "The question is in the chat.", tone: "muted" },
      action: { id: "openAgent", label: "Open to answer", kind: "primary", agentKey: key("asking") },
    });
    expect(second?.queue?.action).toEqual({ id: "review", label: "Open to answer", icon: null, kind: "primary" });
  });

  it("builds a Finished row with PR badge, CI and context, and Review", () => {
    const pr: PrInfo = {
      number: 7,
      url: "https://github.com/o/r/pull/7",
      title: "T",
      state: "open",
      ci: { state: "passed", counts: null },
      review: null,
      mergeable: null,
      baseRef: null,
      headRef: null,
      failing: [],
    };
    const result = inboxSections(build([ws("w", "brain", { indicator: "attention" })], { prs: { w: pr } }));
    const row = find(result.sections, "finished")?.children[0];
    expect(row?.queue?.line2.map((part) => part.kind)).toEqual(["pr", "glyph", "text"]);
    expect(row?.queue?.action).toEqual({ id: "review", label: "Review", icon: null, kind: "primary" });
  });

  it("shows Loading for Requests and Asked in chat until every agent feed has loaded", () => {
    const result = inboxSections(
      build(
        [
          ws("w", "brain", { indicator: "needs_input" }),
          ws("f", "brain", { indicator: "failed" }),
          ws("d", "brain", { indicator: "attention" }),
        ],
        { agents: [detail("a", "w")], feed: { a: entry("w", [req("r1")]) }, ready: false },
      ),
    );
    expect(result.loading).toBe(true);
    expect(result.sections.map((section) => section.key)).toEqual([
      "section:inbox:failed",
      "section:inbox:finished",
    ]);
  });

  it("merges Requests and Asked in chat into Needs input while the agent feed is in error", () => {
    const result = inboxSections(
      build(
        [
          ws("w2", "brain", { indicator: "needs_input", statusEnteredAt: NOW - HOUR }),
          ws("w1", "brain", { indicator: "needs_input", statusEnteredAt: NOW - 2 * HOUR }),
          ws("f", "brain", { indicator: "failed", statusEnteredAt: NOW - HOUR }),
        ],
        { agents: [detail("bad", "f", { status: "error" })], feed: null, ready: false },
      ),
    );
    expect(result.degraded).toBe(true);
    expect(result.loading).toBe(false);
    expect(result.sections.map((section) => [section.key, section.label, section.icon])).toEqual([
      ["section:inbox:needs", "Needs input", "CircleAlert"],
      ["section:inbox:failed", "Failed", "CircleX"],
    ]);
    expect(titles(result.sections[0])).toEqual(["w1", "w2"]);
    expect(result.sections[0]?.children[0]?.detail?.since).toBe(NOW - 2 * HOUR);
    expect(result.sections[0]?.children[0]?.queue?.action?.label).toBe("Open to answer");
    const failed = result.sections[1]?.children[0]?.queue;
    expect(failed?.excerpt?.text).toBe("Agent stopped with an error");
    expect(failed?.actions?.map((action) => action.label)).toEqual(["Retry", "Open"]);
  });

  it("says what a worker holds up and how many workers wait on a coordinator", () => {
    const result = inboxSections(
      build(
        [
          ws("lead", "brain", { title: "Lead", indicator: "failed" }),
          ws("w1", "brain", { indicator: "needs_input", ...workerOf("lead-agent") }),
          ws("w2", "brain", { indicator: "running", ...workerOf("lead-agent") }),
          ws("w3", "brain", { indicator: "done", ...workerOf("lead-agent") }),
        ],
        {
          parents: [coordinatorAgent("lead-agent", "lead")],
          agents: [detail("a", "w1")],
          feed: { a: entry("w1", [req("r1")]) },
        },
      ),
    );
    expect(find(result.sections, "requests")?.children[0]?.queue?.line3Parts).toEqual([
      { kind: "glyph", icon: "CornerDownRight", tone: "warning", text: null, tooltip: "Holds up Lead" },
      { kind: "text", text: "Holds up Lead", tone: "warning" },
    ]);
    expect(find(result.sections, "failed")?.children[0]?.queue?.line3Parts).toEqual([
      { kind: "glyph", icon: "Workflow", tone: "warning", text: null, tooltip: "Coordinator: 2 workers wait on this" },
      { kind: "text", text: "Coordinator: 2 workers wait on this", tone: "warning" },
    ]);
  });

  it("gives every row the archive risk for its menu while the git family is healthy", () => {
    const dirty: GitInfo = { runtime: { dirty: true, ahead: 0, aheadOfBase: null, branch: "b" }, scripts: [] };
    const workspaces = [ws("w", "brain", { indicator: "failed" }), ws("d", "brain", { indicator: "attention" })];
    const healthy = inboxSections(build(workspaces, { gits: { w: dirty } }));
    expect(find(healthy.sections, "failed")?.children[0]?.queue?.risk).toEqual({
      reasons: ["uncommitted changes"],
      branchDeleted: false,
    });
    expect(find(healthy.sections, "finished")?.children[0]?.queue?.risk).toEqual({
      reasons: ["git status unknown"],
      branchDeleted: false,
    });
    const broken = inboxSections(build(workspaces, { gits: { w: dirty }, health: { pr: true, git: false } }));
    expect(find(broken.sections, "failed")?.children[0]?.queue?.risk).toBeUndefined();
  });

  it("keeps unchanged nodes and sections from the previous result", () => {
    const value = build([ws("f", "brain", { indicator: "failed" })]);
    const first = inboxSections(value);
    const second = inboxSections({ ...value }, first);
    expect(second.sections[0]).toBe(first.sections[0]);
  });
});

describe("Inbox rows answered from here", () => {
  const workspaces = (indicator: "needs_input" | "running") => [
    ws("w", "brain", { indicator, statusEnteredAt: NOW - 2 * HOUR }),
    ws("v", "brain", { indicator: "needs_input", statusEnteredAt: NOW - HOUR }),
  ];
  const agents = [detail("a", "w"), detail("b", "v")];
  const before = (answered: string[] = []) =>
    inboxSections(
      build(workspaces("needs_input"), {
        agents,
        feed: { a: entry("w", [req("r1", { title: "r1" })]), b: entry("v", [req("s1", { title: "s1" })]) },
        answered,
      }),
    );
  const after = (
    indicator: "needs_input" | "running",
    answered: string[],
    previous: InboxResult | null = before(answered),
  ) =>
    inboxSections(
      build(workspaces(indicator), {
        agents,
        feed: { a: entry("w", []), b: entry("v", [req("s1", { title: "s1" })]) },
        answered,
      }),
      previous,
    );

  it("keeps the answered row in its place, not in Asked in chat, until the workspace leaves needs input", () => {
    const first = before(["w"]);
    const held = after("needs_input", ["w"], first);
    expect(titles(find(held.sections, "requests"))).toEqual(["Bash: r1", "Bash: s1"]);
    expect(find(held.sections, "requests")?.children[0]).toBe(find(first.sections, "requests")?.children[0]);
    expect(find(held.sections, "chat")).toBeUndefined();
    expect(held.searchText.get(`${inboxSectionKey("requests")}/${key("a")}/r1`)).toBe("Bash r1");
  });

  it("shows the workspace in Asked in chat once the hold is released", () => {
    const released = after("needs_input", [], before(["w"]));
    expect(titles(find(released.sections, "requests"))).toEqual(["Bash: s1"]);
    expect(titles(find(released.sections, "chat"))).toEqual(["w"]);
  });

  it("drops the row once the workspace leaves needs input", () => {
    const moved = after("running", ["w"]);
    expect(titles(find(moved.sections, "requests"))).toEqual(["Bash: s1"]);
    expect(find(moved.sections, "chat")).toBeUndefined();
  });

  it("holds only rows of answered workspaces, and only ones Inbox showed", () => {
    const first = before(["v"]);
    const result = after("needs_input", ["v"], first);
    expect(titles(find(result.sections, "chat"))).toEqual(["w"]);
    const fresh = after("needs_input", ["w"], null);
    expect(titles(find(fresh.sections, "chat"))).toEqual(["w"]);
  });

  it("drops a held row whose workspace is no longer listed", () => {
    const first = before(["w"]);
    const result = inboxSections(
      build([ws("v", "brain", { indicator: "needs_input" })], {
        agents,
        feed: { b: entry("v", [req("s1", { title: "s1" })]) },
        answered: ["w"],
      }),
      first,
    );
    expect(titles(find(result.sections, "requests"))).toEqual(["Bash: s1"]);
  });
});

describe("Inbox strip, empty state and footer", () => {
  const value = build(
    [
      ws("w", "brain", { indicator: "needs_input", statusEnteredAt: NOW - HOUR }),
      ws("chat", "brain", { indicator: "needs_input", statusEnteredAt: NOW - 3 * HOUR }),
      ws("f", "brain", { indicator: "failed", statusEnteredAt: NOW - 2 * HOUR }),
      ws("d", "brain", { indicator: "attention", statusEnteredAt: NOW - 9 * HOUR }),
    ],
    {
      agents: [detail("a", "w"), detail("run", "d", { status: "running" }), detail("bg", "d", { status: "running", background: true })],
      feed: { a: entry("w", [req("r1"), req("r2")]) },
    },
  );

  it("counts distinct agents with requests plus Failed and Asked in chat rows, with the oldest wait", () => {
    const { sections } = inboxSections(value);
    expect(inboxStrip(sections, NOW)).toBe("3 agents stopped on you · oldest 3h");
    expect(inboxStrip(sections.filter((section) => section.key === inboxSectionKey("requests")), NOW)).toBe(
      "1 agent stopped on you · oldest 1h",
    );
    expect(inboxStrip(sections.filter((section) => section.key === inboxSectionKey("finished")), NOW)).toBe("");
  });

  it("counts running visible agents", () => {
    expect(inboxSections(value).working).toBe(1);
  });

  it("says nothing waits, or no matches while searching", () => {
    expect(inboxEmpty({ searching: false, working: 2 })).toEqual({
      title: "Nothing is waiting on you",
      body: "2 agents working.",
    });
    expect(inboxEmpty({ searching: true, working: 2 })).toEqual({ title: "No matches", body: null });
  });

  it("adds a footer when only Finished, unread has rows", () => {
    const { sections } = inboxSections(value);
    expect(inboxFooter(sections, 1)).toBeNull();
    expect(inboxFooter(sections.filter((section) => section.key === inboxSectionKey("finished")), 1)).toBe(
      "No agent is stopped on you. 1 agent working.",
    );
    expect(inboxFooter([], 1)).toBeNull();
  });
});

describe("Inbox search and Answer", () => {
  const value = build(
    [
      ws("w", "brain", { indicator: "needs_input" }),
      ws("chat", "brain", { indicator: "needs_input" }),
      ws("f", "brain", { indicator: "failed" }),
    ],
    {
      agents: [detail("a", "w"), detail("bad", "f", { status: "error" })],
      feed: {
        a: entry("w", [
          req("r1", { kind: "question", input: { questions: [{ question: "Which colour?", header: "C", options: [] }] } }),
          req("r2", { description: "rm -rf build" }),
        ]),
        bad: entry("f", [], { lastError: "quota exceeded" }),
      },
    },
  );

  it("matches request text and the error text on their own rows", () => {
    const result = inboxSections(value);
    const search = (term: string) =>
      searchSections(result.sections, [term], new Map(), value.index, new Map(), result.searchText).sections.flatMap(
        (section) => section.children.map((node) => node.key),
      );
    expect(search("colour")).toEqual([`section:inbox:requests/${key("a")}/r1`]);
    expect(search("build")).toEqual([`section:inbox:requests/${key("a")}/r2`]);
    expect(search("quota")).toEqual([`section:inbox:failed/${key("f")}`]);
  });

  it("finds the workspace's first request row, else its Asked in chat row", () => {
    const { sections } = inboxSections(value);
    expect(answerTarget(sections, key("w"))).toBe(`section:inbox:requests/${key("a")}/r1`);
    expect(answerTarget(sections, key("chat"))).toBe(`section:inbox:chat/${key("chat")}`);
    expect(answerTarget(sections, key("f"))).toBeNull();
    const degraded = inboxSections({ ...value, feed: null });
    expect(answerTarget(degraded.sections, key("w"))).toBe(`section:inbox:needs/${key("w")}`);
  });
});
