import { describe, expect, it } from "vitest";
import {
  BASELINE_MAX,
  type Baseline,
  type BaselineEntry,
  type CatchUpInput,
  captureCatchUpHold,
  catchUp,
  catchUpEmpty,
  catchUpFooter,
  catchUpSectionKey,
  catchUpSections,
  catchUpStrip,
  catchupSettings,
  changeSignature,
  changeText,
  clockLabel,
  firstRunDue,
  markAllSeen,
  markSeen,
} from "../shared/catchup";
import type { GitInfo } from "../shared/git";
import { viewSettings } from "../shared/layout";
import type { FeedHealth, PrInfo } from "../shared/pr";
import { lineText } from "../shared/queues";
import type { WorkspaceInfo } from "../shared/tree";
import { searchSections } from "../shared/views";
import { HOUR, MIDNIGHT, MIN, agent, input, key, ws, workerOf } from "./fixtures";

const t = (hours: number) => MIDNIGHT + hours * HOUR;
const AT = t(9);
const iso = (time: number) => new Date(time).toISOString();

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
const healthy: FeedHealth = { pr: true, git: true };
const prDown: FeedHealth = { pr: false, git: true };

const entry = (fields: Partial<BaselineEntry> = {}): BaselineEntry => ({
  t: "title",
  c: "ctx",
  i: "running",
  pr: null,
  ci: null,
  rv: null,
  ...fields,
});

const baseline = (
  workspaces: Record<string, BaselineEntry>,
  seen?: Record<string, string>,
): Baseline => ({ at: iso(AT), workspaces, ...(seen ? { seen } : {}) });

function now(
  workspaces: WorkspaceInfo[],
  options: {
    prs?: Record<string, PrInfo>;
    gits?: Record<string, GitInfo>;
    health?: FeedHealth;
    loaded?: (hostId: string) => boolean;
    connected?: boolean;
    feed?: readonly string[];
    /** Workspaces whose descriptor can't say whether there's a PR. */
    unknown?: readonly string[];
    agents?: ReturnType<typeof agent>[];
  } = {},
): CatchUpInput {
  const feed = new Set(options.feed ?? workspaces.map((workspace) => workspace.key));
  const unknown = new Set(options.unknown ?? []);
  return {
    ...input(workspaces, options.agents ?? []),
    prs: new Map(Object.entries(options.prs ?? {})),
    gits: new Map(Object.entries(options.gits ?? {})),
    health: options.health ?? healthy,
    loaded: options.loaded ?? (() => true),
    connected: options.connected ?? true,
    feedLists: (workspaceKey) => feed.has(workspaceKey),
    prKnown: (workspaceKey) => !unknown.has(workspaceKey),
  };
}

describe("catchup document", () => {
  const parse = (value: unknown) => catchupSettings.schema.parse(value);

  it("is its own device document, version 1", () => {
    expect(catchupSettings.id).toBe("catchup");
    expect(catchupSettings.scope).toBe("device");
    expect(catchupSettings.version).toBe(1);
  });

  it("leaves the view document's schema as it was", () => {
    expect(viewSettings.schema.parse({ expanded: ["folder:a"], baseline: baseline({}) })).toStrictEqual({
      expanded: ["folder:a"],
    });
  });

  it("parses an empty document and a valid baseline", () => {
    expect(parse({})).toStrictEqual({});
    const value = baseline({ [key("a")]: entry({ pr: "open", ci: "passed", rv: "approved" }) }, {
      [key("a")]: "[]",
    });
    expect(parse({ baseline: value })).toStrictEqual({ baseline: value });
  });

  it("drops an invalid baseline without failing the document", () => {
    expect(parse({ baseline: "x" })).toStrictEqual({});
    expect(parse({ baseline: { at: "not a time", workspaces: {} } })).toStrictEqual({});
    expect(parse({ baseline: { at: iso(AT) } })).toStrictEqual({});
  });

  it("drops an entry with an unknown status, keeping the rest", () => {
    const value = parse({
      baseline: { at: iso(AT), workspaces: { [key("a")]: entry(), [key("b")]: { ...entry(), i: "paused" } } },
    });
    expect(Object.keys(value.baseline?.workspaces ?? {})).toEqual([key("a")]);
  });

  it("reads back what markAllSeen and markSeen write, through the schema and JSON", () => {
    const workspaces = [ws("a", "docksnap", { indicator: "attention" }), ws("b", "docksnap")];
    const written = markAllSeen(
      baseline({ [key("a")]: entry() }),
      { ...now(workspaces, { prs: { [key("a")]: pr({ ci: { state: "passed", counts: null } }) }, unknown: [key("b")] }), hosts: ["mac"] },
      t(14),
    );
    const seen = markSeen(written, key("a"), changeSignature([{ kind: "status", from: "running", to: "done" }]), new Set());
    for (const value of [written, seen]) {
      const stored = JSON.parse(JSON.stringify(parse({ baseline: value })));
      expect(parse(stored)).toStrictEqual({ baseline: value });
    }
  });

  it("reads PR fields it doesn't know as unknown, and an invalid seen as none", () => {
    const value = parse({
      baseline: { at: iso(AT), workspaces: { [key("a")]: { t: "a", c: "", i: "done", pr: "weird", ci: 3 } }, seen: 4 },
    });
    expect(value).toStrictEqual({ baseline: { at: iso(AT), workspaces: { [key("a")]: { t: "a", c: "", i: "done" } } } });
  });
});

describe("catchUp", () => {
  it("lists a status change", () => {
    const result = catchUp(baseline({ [key("a")]: entry({ i: "running" }) }), now([ws("a", "docksnap", { indicator: "failed" })]));
    expect(result.changes).toHaveLength(1);
    expect(result.changes[0]?.section).toBe("needs");
    expect(result.changes[0]?.parts).toEqual([{ kind: "status", from: "running", to: "failed" }]);
  });

  it("doesn't list a change whose only part is a status change to running", () => {
    const result = catchUp(baseline({ [key("a")]: entry({ i: "done" }) }), now([ws("a", "docksnap", { indicator: "running" })]));
    expect(result.changes).toEqual([]);
  });

  it("doesn't list a change to waiting alone, and lists one from waiting to done", () => {
    const to = (from: "done" | "waiting", indicator: "done" | "waiting") =>
      catchUp(baseline({ [key("a")]: entry({ i: from }) }), now([ws("a", "docksnap", { indicator })])).changes;
    expect(to("done", "waiting")).toEqual([]);
    expect(to("waiting", "done")[0]?.section).toBe("finished");
  });

  it("keeps a waiting entry through the schema", () => {
    const value = baseline({ [key("a")]: entry({ i: "waiting" }) });
    expect(catchupSettings.schema.parse({ baseline: value })).toStrictEqual({ baseline: value });
  });

  it("lists a change to running with a PR change, under PR and checks", () => {
    const result = catchUp(
      baseline({ [key("a")]: entry({ i: "done" }) }),
      now([ws("a", "docksnap", { indicator: "running" })], { prs: { [key("a")]: pr() } }),
    );
    expect(result.changes[0]?.section).toBe("pr");
    expect(changeText(result.changes[0]?.parts ?? [])).toBe("Done → Working · PR #412 opened");
  });

  it("sorts each status change into its section", () => {
    const b = baseline({
      [key("n")]: entry({ i: "running" }),
      [key("f")]: entry({ i: "running" }),
      [key("d")]: entry({ i: "needs_input" }),
    });
    const result = catchUp(
      b,
      now([
        ws("n", "docksnap", { indicator: "needs_input" }),
        ws("f", "docksnap", { indicator: "attention" }),
        ws("d", "docksnap", { indicator: "done" }),
      ]),
    );
    const section = (id: string) => result.changes.find((change) => change.workspace.key === key(id))?.section;
    expect(section("n")).toBe("needs");
    expect(section("f")).toBe("finished");
    expect(section("d")).toBe("finished");
  });

  it("doesn't count Ready to review to Done as a change: the user opened it", () => {
    const b = baseline({ [key("a")]: entry({ i: "attention" }), [key("b")]: entry({ i: "done" }) });
    const result = catchUp(
      b,
      now([ws("a", "docksnap", { indicator: "done" }), ws("b", "docksnap", { indicator: "attention" })]),
    );
    expect(result.changes.map((change) => change.workspace.key)).toEqual([key("b")]);
  });

  it("compares PR, CI and review when both sides are known", () => {
    const b = baseline({ [key("a")]: entry({ i: "done", pr: "open", ci: "running", rv: "pending" }) });
    const result = catchUp(
      b,
      now([ws("a", "docksnap")], {
        prs: { [key("a")]: pr({ state: "merged", ci: { state: "failed", counts: null }, review: "approved" }) },
      }),
    );
    expect(result.changes[0]?.section).toBe("pr");
    expect(changeText(result.changes[0]?.parts ?? [])).toBe("PR #412 merged · checks went red · approved");
  });

  it("never compares PR fields the baseline holds as unknown", () => {
    const b = baseline({ [key("a")]: { t: "a", c: "", i: "done" } });
    const result = catchUp(b, now([ws("a", "docksnap")], { prs: { [key("a")]: pr() } }));
    expect(result.changes).toEqual([]);
  });

  it("never compares PR fields while the PR family is in error", () => {
    const b = baseline({ [key("a")]: entry({ i: "done", pr: "open" }) });
    expect(catchUp(b, now([ws("a", "docksnap")], { health: prDown })).changes).toEqual([]);
  });

  it("treats PR fields as unknown until the workspace's host has loaded and its feed lists it", () => {
    const b = baseline({ [key("a")]: entry({ i: "done", pr: "open" }) });
    expect(catchUp(b, now([ws("a", "docksnap")], { loaded: () => false })).changes).toEqual([]);
    expect(catchUp(b, now([ws("a", "docksnap")], { feed: [] })).changes).toEqual([]);
  });

  it("treats PR fields as unknown where the descriptor can't say: no runtime, features off, a forge error", () => {
    const b = baseline({ [key("a")]: entry({ i: "done", pr: "open" }), [key("b")]: entry({ i: "done", pr: null, ci: null }) });
    const workspaces = [ws("a", "docksnap"), ws("b", "docksnap")];
    const prs = { [key("b")]: pr({ ci: { state: "failed", counts: null } }) };
    expect(catchUp(b, now(workspaces, { prs, unknown: [key("a"), key("b")] })).changes).toEqual([]);
  });

  it("doesn't list a change to none", () => {
    const b = baseline({ [key("a")]: entry({ i: "done", pr: "open", ci: "passed", rv: "approved" }) });
    expect(catchUp(b, now([ws("a", "docksnap")])).changes).toEqual([]);
  });

  it("lists Started for a workspace created after the baseline, by its coordinator", () => {
    const workspaces = [
      ws("lead", "docksnap", { createdAt: t(1), title: "Coordinator" }),
      ws("w", "docksnap", { createdAt: t(10), ...workerOf("leadAgent") }),
      ws("solo", "docksnap", { createdAt: t(11) }),
    ];
    const result = catchUp(
      baseline({ [key("lead")]: entry({ i: "done" }) }),
      now(workspaces, { agents: [agent("leadAgent", "lead")] }),
    );
    const text = (id: string) =>
      changeText(result.changes.find((change) => change.workspace.key === key(id))?.parts ?? []);
    expect(text("w")).toBe("Started by Coordinator");
    expect(text("solo")).toBe("Started");
    expect(result.changes.every((change) => change.section === "started" || change.workspace.key === key("lead"))).toBe(true);
  });

  it("doesn't list Started for a null or earlier createdAt", () => {
    const result = catchUp(
      baseline({}),
      now([ws("a", "docksnap", { createdAt: null }), ws("b", "docksnap", { createdAt: t(8) })]),
    );
    expect(result.changes).toEqual([]);
  });

  it("lists Started up to 5 minutes before the baseline, for clock skew", () => {
    const result = catchUp(
      baseline({}),
      now([
        ws("in", "docksnap", { createdAt: AT - 4 * MIN }),
        ws("edge", "docksnap", { createdAt: AT - 5 * MIN }),
        ws("out", "docksnap", { createdAt: AT - 6 * MIN }),
      ]),
    );
    expect(result.changes.map((change) => change.workspace.key)).toEqual([key("in")]);
  });

  it("lists Gone only on a loaded host with the feed connected", () => {
    const b = baseline({ [key("a")]: entry({ t: "Old title", c: "Fivetro › docksnap" }) });
    expect(catchUp(b, now([], { feed: [] })).gone).toEqual([
      { key: key("a"), entry: entry({ t: "Old title", c: "Fivetro › docksnap" }) },
    ]);
    expect(catchUp(b, now([], { feed: [], loaded: () => false })).gone).toEqual([]);
    expect(catchUp(b, now([], { feed: [], connected: false })).gone).toEqual([]);
  });

  it("lists an archiving workspace as Gone, and not one the feed still lists", () => {
    const b = baseline({ [key("a")]: entry(), [key("b")]: entry() });
    const result = catchUp(b, now([ws("a", "docksnap", { archiving: true })], { feed: [key("a"), key("b")] }));
    expect(result.gone.map((item) => item.key)).toEqual([key("a")]);
    expect(result.changes).toEqual([]);
  });
});

describe("changeText and changeSignature", () => {
  it("words each part", () => {
    expect(changeText([{ kind: "status", from: "needs_input", to: "attention" }])).toBe("Needs input → Ready to review");
    expect(changeText([{ kind: "pr", from: "open", to: "draft", number: 7 }])).toBe("PR #7 draft");
    expect(changeText([{ kind: "pr", from: null, to: "draft", number: 7 }])).toBe("PR #7 opened");
    expect(changeText([{ kind: "ci", from: "failed", to: "passed" }])).toBe("checks went green");
    expect(changeText([{ kind: "ci", from: null, to: "running" }])).toBe("checks running");
    expect(changeText([{ kind: "review", from: "approved", to: "changes_requested" }])).toBe("changes requested");
    expect(changeText([{ kind: "review", from: null, to: "pending" }])).toBe("review pending");
  });

  it("is the JSON of the parts, where Ready to review and Done read the same", () => {
    const toAttention = changeSignature([{ kind: "status", from: "running", to: "attention" }]);
    expect(toAttention).toBe(changeSignature([{ kind: "status", from: "running", to: "done" }]));
    expect(toAttention).not.toBe(changeSignature([{ kind: "status", from: "running", to: "failed" }]));
    expect(changeSignature([{ kind: "started", by: "A" }])).toBe(changeSignature([{ kind: "started", by: "B" }]));
  });
});

describe("catchUpSections", () => {
  const workspaces = [
    ws("needs", "docksnap", { indicator: "needs_input", statusEnteredAt: t(10) }),
    ws("fin1", "docksnap", { indicator: "done", statusEnteredAt: t(11) }),
    ws("fin2", "lookout", { indicator: "attention", statusEnteredAt: t(12) }),
    ws("prs", "brain", { indicator: "done" }),
    ws("new", "docksnap", { createdAt: t(10), statusEnteredAt: t(10) }),
    ws("same", "docksnap", { indicator: "done" }),
  ];
  const b = baseline({
    [key("needs")]: entry({ i: "running" }),
    [key("fin1")]: entry({ i: "running" }),
    [key("fin2")]: entry({ i: "running" }),
    [key("prs")]: entry({ i: "done", pr: null }),
    [key("same")]: entry({ i: "done" }),
    [key("zed")]: entry({ t: "Zed", c: "x" }),
    [key("alpha")]: entry({ t: "alpha", c: "y" }),
  });
  const data = now(workspaces, { prs: { [key("prs")]: pr() }, feed: workspaces.map((item) => item.key) });

  it("orders sections and rows: newest activity first, Gone by title", () => {
    const result = catchUpSections(b, data, []);
    expect(result.sections.map((section) => section.key)).toEqual(
      ["needs", "finished", "pr", "started", "gone"].map((id) => catchUpSectionKey(id as never)),
    );
    const finished = result.sections[1]!;
    expect(finished.children.map((node) => node.workspaceKey)).toEqual([key("fin2"), key("fin1")]);
    const gone = result.sections[4]!;
    expect(gone.children.map((node) => node.title)).toEqual(["alpha", "Zed"]);
    expect(gone.tooltip).toBe("In the baseline, no longer open");
    expect(result.unchanged).toBe(1);
  });

  it("draws change rows: change text, PR badge then context, a Mark seen button", () => {
    const result = catchUpSections(b, data, []);
    const row = result.sections[2]!.children[0]!;
    expect(lineText(row.queue!.line2)).toBe("PR #412 opened");
    expect(row.queue!.line3Parts?.map((part) => part.kind)).toEqual(["pr", "separator", "text"]);
    expect(row.queue!.action).toMatchObject({ id: "seen", kind: "ghost", icon: "Check" });
    expect(row.queue!.seen).toBeUndefined();
    expect(row.detail?.sinceKind).toBe("activity");
  });

  it("tells the row menu's archive what it risks, unknown while the git family is in error", () => {
    const dirty: GitInfo = { runtime: { dirty: true, ahead: 0, aheadOfBase: null, branch: "b" }, scripts: [] };
    const withGit = now(workspaces, { prs: { [key("prs")]: pr() }, gits: { [key("needs")]: dirty } });
    expect(catchUpSections(b, withGit, []).sections[0]!.children[0]!.queue!.risk).toEqual({
      reasons: ["uncommitted changes"],
      branchDeleted: false,
    });
    const gitDown = now(workspaces, { health: { pr: true, git: false } });
    expect(catchUpSections(b, gitDown, []).sections[0]!.children[0]!.queue!.risk).toBeUndefined();
  });

  it("draws Gone rows from the baseline: struck title, context, no action", () => {
    const row = catchUpSections(b, data, []).sections[4]!.children[0]!;
    expect(row.title).toBe("alpha");
    expect(row.detail?.context).toBe("y");
    expect(row.queue).toMatchObject({ gone: true, action: null, lead: { icon: "Archive" } });
  });

  it("marks a row seen while its signature matches, and unseen once it changes", () => {
    const signature = changeSignature([{ kind: "status", from: "running", to: "needs_input" }]);
    const seen = catchUpSections({ ...b, seen: { [key("needs")]: signature } }, data, []);
    const row = seen.sections[0]!.children[0]!;
    expect(row.queue!.seen).toBe(true);
    expect(row.queue!.action).toBeNull();
    const stale = catchUpSections({ ...b, seen: { [key("needs")]: "[]" } }, data, []);
    expect(stale.sections[0]!.children[0]!.queue!.seen).toBeUndefined();
    expect(seen.signatures.get(key("needs"))).toBe(signature);
  });

  it("keeps a held workspace in its section and place after its change goes away", () => {
    const hold = { workspaceKey: key("fin1"), mode: "catchup" as const, section: "finished", activity: t(13) };
    const moved = workspaces.map((item) => (item.key === key("fin1") ? { ...item, indicator: "running" as const } : item));
    const result = catchUpSections(b, now(moved, { prs: { [key("prs")]: pr() } }), [hold]);
    const finished = result.sections.find((section) => section.key === catchUpSectionKey("finished"))!;
    expect(finished.children.map((node) => node.workspaceKey)).toEqual([key("fin1"), key("fin2")]);
  });

  it("searches change text and Gone rows' baseline title and context", () => {
    const result = catchUpSections(b, data, []);
    const find = (terms: string[]) =>
      searchSections(result.sections, terms, new Map(), data.index, new Map(), result.searchText)
        .sections.flatMap((section) => section.children.map((node) => node.title));
    expect(find(["opened"])).toEqual(["prs"]);
    expect(find(["zed"])).toEqual(["Zed"]);
    expect(find(["y"])).toContain("alpha");
  });

  it("counts unchanged and working workspaces with held and Gone rows present", () => {
    const hold = { workspaceKey: key("fin1"), mode: "catchup" as const, section: "finished", activity: t(13) };
    const moved = workspaces.map((item) => (item.key === key("fin1") ? { ...item, indicator: "running" as const } : item));
    const result = catchUpSections(b, now(moved, { prs: { [key("prs")]: pr() } }), [hold]);
    // Rows: needs, fin1 (held), fin2, prs, new and two Gone; only "same" has none.
    expect(result.listed).toBe(7);
    expect(result.unchanged).toBe(1);
    expect(result.working).toBe(1);
  });

  it("never offers a Gone row as the search's first workspace to open", () => {
    const result = catchUpSections(b, data, []);
    const first = (terms: string[]) =>
      searchSections(result.sections, terms, new Map(), data.index, new Map(), result.searchText).firstWorkspace;
    expect(first(["zed"])).toBeNull();
    expect(first(["opened"])).toBe(key("prs"));
  });

  it("is empty without a baseline", () => {
    expect(catchUpSections(undefined, data, []).sections).toEqual([]);
  });
});

describe("holds", () => {
  it("captures the section and activity of an opened row", () => {
    const workspace = ws("a", "docksnap", { indicator: "failed", statusEnteredAt: t(10) });
    const b = baseline({ [key("a")]: entry({ i: "running" }) });
    expect(captureCatchUpHold(workspace, b, now([workspace]))).toEqual({
      workspaceKey: key("a"),
      mode: "catchup",
      section: "needs",
      activity: t(10),
    });
    expect(captureCatchUpHold(ws("b", "docksnap"), b, now([ws("b", "docksnap")]))).toBeNull();
  });
});

describe("markAllSeen", () => {
  const at = t(14);

  it("writes one entry per listed workspace on a loaded host, with PR fields when healthy", () => {
    const workspaces = [
      ws("a", "docksnap", { indicator: "attention", title: "x".repeat(100) }),
      ws("b", "brain", { archiving: true }),
    ];
    const next = markAllSeen(
      baseline({ [key("a")]: entry() }, { [key("a")]: "[]" }),
      { ...now(workspaces, { prs: { [key("a")]: pr({ ci: { state: "passed", counts: null }, review: "approved" }) } }), hosts: ["mac"] },
      at,
    );
    expect(next).toEqual({
      at: iso(at),
      workspaces: {
        [key("a")]: { t: "x".repeat(80), c: "Fivetro › WarehouseNow › docksnap", i: "attention", pr: "open", ci: "passed", rv: "approved" },
      },
    });
  });

  it("copies old PR fields while the PR family is in error, or leaves them absent", () => {
    const workspaces = [ws("a", "docksnap"), ws("b", "docksnap")];
    const next = markAllSeen(
      baseline({ [key("a")]: entry({ pr: "draft", ci: "running", rv: "pending" }) }),
      { ...now(workspaces, { health: prDown }), hosts: ["mac"] },
      at,
    );
    expect(next.workspaces[key("a")]).toMatchObject({ pr: "draft", ci: "running", rv: "pending", i: "done" });
    expect(next.workspaces[key("b")]).toEqual({ t: "b", c: "Fivetro › WarehouseNow › docksnap", i: "done" });
  });

  it("records unknown PR fields as the old ones, and never replaces a known old value with none", () => {
    const workspaces = [ws("a", "docksnap"), ws("b", "docksnap"), ws("c", "docksnap")];
    const next = markAllSeen(
      baseline({
        [key("a")]: entry({ pr: "open", ci: "passed", rv: "approved" }),
        [key("b")]: { t: "b", c: "", i: "done" },
        [key("c")]: entry({ pr: "merged", ci: "failed", rv: "pending" }),
      }),
      { ...now(workspaces, { unknown: [key("a"), key("b")] }), hosts: ["mac"] },
      at,
    );
    expect(next.workspaces[key("a")]).toMatchObject({ pr: "open", ci: "passed", rv: "approved" });
    expect(next.workspaces[key("b")]).toEqual({ t: "b", c: "Fivetro › WarehouseNow › docksnap", i: "done" });
    expect(next.workspaces[key("c")]).toMatchObject({ pr: "merged", ci: "failed", rv: "pending" });
  });

  it("writes a listed workspace on a host that isn't loaded, with its indicator and old or absent PR fields", () => {
    const pi = (id: string) => JSON.stringify(["pi", id]);
    const on = (id: string, indicator: WorkspaceInfo["indicator"]) => ({ ...ws(id, "docksnap", { indicator }), key: pi(id) });
    const next = markAllSeen(
      baseline({ [pi("p1")]: entry({ i: "running", pr: "open" }) }),
      { ...now([on("p1", "failed"), on("p2", "attention")], { loaded: (hostId) => hostId === "mac", feed: [] }), hosts: ["mac", "pi"] },
      at,
    );
    expect(next.workspaces[pi("p1")]).toMatchObject({ i: "failed", pr: "open", ci: null, rv: null });
    expect(next.workspaces[pi("p2")]).toEqual({ t: "p2", c: "Fivetro › WarehouseNow › docksnap", i: "attention" });
  });

  it("keeps old entries the feed still lists while the snapshot list lags", () => {
    const next = markAllSeen(
      baseline({ [key("lag")]: entry({ t: "lagging" }), [key("gone")]: entry() }),
      { ...now([ws("a", "docksnap")], { feed: [key("a"), key("lag")] }), hosts: ["mac"] },
      at,
    );
    expect(Object.keys(next.workspaces).sort()).toEqual([key("a"), key("lag")].sort());
    expect(next.workspaces[key("lag")]).toEqual(entry({ t: "lagging" }));
  });

  it("copies entries of configured hosts that aren't loaded, and drops removed hosts", () => {
    const pi = JSON.stringify(["pi", "p1"]);
    const gone = JSON.stringify(["old", "o1"]);
    const next = markAllSeen(
      baseline({ [pi]: entry({ t: "on pi" }), [gone]: entry(), [key("x")]: entry() }),
      { ...now([ws("a", "docksnap")], { loaded: (hostId) => hostId === "mac" }), hosts: ["mac", "pi"] },
      at,
    );
    expect(Object.keys(next.workspaces).sort()).toEqual([key("a"), pi].sort());
    expect(next.workspaces[pi]).toEqual(entry({ t: "on pi" }));
  });

  it("caps at 500 by dropping the oldest last activity", () => {
    const listed = Array.from({ length: BASELINE_MAX + 1 }, (_, index) =>
      ws(`w${index}`, "docksnap", { statusEnteredAt: t(index) }),
    );
    const next = markAllSeen(undefined, { ...now(listed), hosts: ["mac"] }, at);
    const keys = Object.keys(next.workspaces);
    expect(keys).toHaveLength(BASELINE_MAX);
    expect(keys).not.toContain(key("w0"));
    expect(keys).toContain(key(`w${BASELINE_MAX}`));
  });

  it("drops copied offline-host entries before any listed one, even one with no activity", () => {
    const listed = Array.from({ length: BASELINE_MAX - 1 }, (_, index) =>
      ws(`w${index}`, "docksnap", { statusEnteredAt: t(index) }),
    );
    const copied = JSON.stringify(["aa", "a1"]);
    const next = markAllSeen(
      baseline({ [copied]: entry() }),
      { ...now([...listed, ws("zz", "docksnap")], { loaded: (hostId) => hostId === "mac" }), hosts: ["mac", "aa"] },
      at,
    );
    const keys = Object.keys(next.workspaces);
    expect(keys).toHaveLength(BASELINE_MAX);
    expect(keys).not.toContain(copied);
    expect(keys).toContain(key("zz"));
  });
});

describe("markSeen", () => {
  it("records the signature and keeps only seen keys still in the baseline or listed", () => {
    const b = baseline({ [key("a")]: entry() }, { [key("a")]: "x", [key("old")]: "y", [key("new")]: "z" });
    expect(markSeen(b, key("b"), "sig", new Set([key("b"), key("new")])).seen).toEqual({
      [key("a")]: "x",
      [key("new")]: "z",
      [key("b")]: "sig",
    });
  });
});

describe("firstRunDue", () => {
  const hosts = (...statuses: string[]) => statuses.map((status, index) => ({ serverId: `h${index}`, status }));

  const ready = { status: "ready" as const, baseline: undefined };

  it("waits for the document, an online host, and every online host's feed", () => {
    const loaded = () => true;
    expect(firstRunDue({ doc: ready, hosts: hosts("online"), loaded })).toBe(true);
    expect(firstRunDue({ doc: { status: "loading", baseline: undefined }, hosts: hosts("online"), loaded })).toBe(false);
    expect(firstRunDue({ doc: { status: "ready", baseline: baseline({}) }, hosts: hosts("online"), loaded })).toBe(false);
    expect(firstRunDue({ doc: ready, hosts: [], loaded })).toBe(false);
    expect(firstRunDue({ doc: ready, hosts: hosts("online", "connecting"), loaded })).toBe(false);
    expect(firstRunDue({ doc: ready, hosts: hosts("online", "offline"), loaded })).toBe(true);
    expect(firstRunDue({ doc: ready, hosts: hosts("online", "online"), loaded: (id) => id === "h0" })).toBe(false);
  });

  it("never runs on an invalid or unreadable document", () => {
    const loaded = () => true;
    for (const status of ["invalid", "error"] as const)
      expect(firstRunDue({ doc: { status, baseline: undefined }, hosts: hosts("online"), loaded })).toBe(false);
  });
});

describe("strip, empty state and footer", () => {
  const local = (day: number, hours: number, minutes: number) => new Date(2026, 10, day, hours, minutes).getTime();

  it("formats the baseline time", () => {
    const today = local(13, 15, 0);
    expect(clockLabel(local(13, 9, 5), today)).toBe("09:05");
    expect(clockLabel(local(12, 23, 40), today)).toBe("Yesterday 23:40");
    expect(clockLabel(local(3, 7, 0), today)).toBe("Nov 3 07:00");
  });

  it("counts unseen rows that the search leaves, Gone rows included", () => {
    const workspaces = [ws("a", "docksnap", { indicator: "failed" }), ws("b", "docksnap", { indicator: "failed" })];
    const signature = changeSignature([{ kind: "status", from: "running", to: "failed" }]);
    const b = { ...baseline({ [key("a")]: entry(), [key("b")]: entry(), [key("c")]: entry() }), seen: { [key("a")]: signature } };
    const result = catchUpSections(b, now(workspaces), []);
    const at = local(13, 9, 5);
    expect(catchUpStrip(result.sections, 3, at, local(13, 15, 0))).toEqual({ text: "Since 09:05 · 2 unseen", button: true });
    expect(catchUpStrip([], 0, at, local(13, 15, 0))).toEqual({ text: "Baseline 09:05", button: false });
  });

  it("says what the empty list means", () => {
    const at = new Date(2026, 10, 13, 9, 5).getTime();
    const nowAt = new Date(2026, 10, 13, 15, 0).getTime();
    expect(catchUpEmpty({ searching: true, tracking: false, at, now: nowAt, working: 1 })).toEqual({ title: "No matches", body: null });
    expect(catchUpEmpty({ searching: false, tracking: true, at, now: nowAt, working: 1 })).toEqual({
      title: "Tracking starts now",
      body: "Changes from here on show up in this list.",
    });
    expect(catchUpEmpty({ searching: false, tracking: false, at, now: nowAt, working: 2 })).toEqual({
      title: "Nothing changed",
      body: "Since 09:05. 2 agents working.",
    });
    expect(catchUpEmpty({ searching: false, tracking: false, at, now: nowAt, working: 1 }).body).toBe(
      "Since 09:05. 1 agent working.",
    );
  });

  it("notes the unchanged count", () => {
    expect(catchUpFooter(3)).toBe(
      "3 workspaces unchanged. Net change only: a failure that recovered in between is not shown.",
    );
    expect(catchUpFooter(1)).toMatch(/^1 workspace unchanged/);
  });
});
