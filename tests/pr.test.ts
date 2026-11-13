import { describe, expect, it } from "vitest";
import {
  type HostPrs,
  type PrInfo,
  EMPTY_HOST,
  MERGED_COLORS,
  applyUpdate,
  ciTooltip,
  createPrFeedStore,
  feedError,
  feedLists,
  loadedSignature,
  nextFeedStatus,
  parsePr,
  prAccessibility,
  prColor,
  prGlyph,
  prKnown,
  prNumberMatches,
  prSearchText,
  prTooltip,
  removeFromHost,
  retryDelay,
  samePr,
  snapshotHost,
  updateWorkspaceId,
  upsertHost,
} from "../shared/pr";

const pullRequest = (fields: Record<string, unknown> = {}) => ({
  number: 412,
  url: "https://github.com/mpran/docksnap/pull/412",
  title: "WN-143: carrier rate import",
  state: "open",
  baseRefName: "main",
  headRefName: "wn-143",
  isMerged: false,
  isDraft: false,
  ...fields,
});

const descriptor = (githubRuntime: unknown, id = "w1") => ({
  id,
  projectId: "p1",
  name: id,
  status: "done",
  githubRuntime,
});

const withPr = (fields: Record<string, unknown> = {}, id = "w1") =>
  descriptor({ featuresEnabled: true, pullRequest: pullRequest(fields) }, id);

function ok(input: unknown): PrInfo {
  const result = parsePr(input);
  if (result.kind !== "ok") throw new Error(`expected ok, got ${JSON.stringify(result)}`);
  return result.pr;
}

const check = (status: string) => ({ name: status, status, url: null });

describe("parsePr", () => {
  it("is none without githubRuntime", () => {
    expect(parsePr({ id: "w1" })).toEqual({ kind: "none" });
    expect(parsePr(descriptor(null))).toEqual({ kind: "none" });
  });

  it("is none with a null or absent pullRequest", () => {
    expect(parsePr(descriptor({ pullRequest: null }))).toEqual({ kind: "none" });
    expect(parsePr(descriptor({ featuresEnabled: false }))).toEqual({ kind: "none" });
  });

  it("reads an open pull request", () => {
    expect(ok(withPr())).toEqual({
      number: 412,
      url: "https://github.com/mpran/docksnap/pull/412",
      title: "WN-143: carrier rate import",
      state: "open",
      ci: null,
      review: null,
      mergeable: null,
      baseRef: "main",
      headRef: "wn-143",
      failing: [],
    });
  });

  it("maps draft, merged and closed", () => {
    expect(ok(withPr({ isDraft: true })).state).toBe("draft");
    expect(ok(withPr({ isMerged: true, state: "closed" })).state).toBe("merged");
    expect(ok(withPr({ state: "merged" })).state).toBe("merged");
    expect(ok(withPr({ state: "closed" })).state).toBe("closed");
    // A draft that was merged or closed is no longer a draft.
    expect(ok(withPr({ state: "closed", isDraft: true })).state).toBe("closed");
    expect(ok(withPr({ isMerged: true, isDraft: true })).state).toBe("merged");
  });

  it("parses the number from GitHub, Gitea and GitLab URLs", () => {
    const from = (url: string) => ok(withPr({ url, number: undefined })).number;
    expect(from("https://github.com/o/r/pull/12")).toBe(12);
    expect(from("https://gitea.example.com/o/r/pulls/34")).toBe(34);
    expect(from("https://gitlab.com/g/sub/r/-/merge_requests/56")).toBe(56);
    expect(from("https://github.com/o/r/pull/78/files?w=1#diff")).toBe(78);
  });

  it("prefers the number field when present", () => {
    expect(ok(withPr({ number: 9, url: "https://github.com/o/r/pull/412" })).number).toBe(9);
  });

  it("is none when the URL carries no pull request number", () => {
    expect(parsePr(withPr({ url: "https://github.com/o/r/compare/main" }))).toEqual({
      kind: "none",
    });
    expect(parsePr(withPr({ url: "not a url" }))).toEqual({ kind: "none" });
  });

  it("is malformed when a used field has the wrong type", () => {
    expect(parsePr(withPr({ state: 3 })).kind).toBe("malformed");
    expect(parsePr(withPr({ checks: "none" })).kind).toBe("malformed");
    expect(parsePr(withPr({ url: undefined })).kind).toBe("malformed");
    expect(parsePr(descriptor("github"))).toMatchObject({ kind: "malformed" });
    expect(parsePr(descriptor({ pullRequest: "412" })).kind).toBe("malformed");
  });

  it("gives a reason when malformed", () => {
    const result = parsePr(withPr({ state: 3 }));
    expect(result.kind === "malformed" && result.reason.length > 0).toBe(true);
  });

  it("is malformed when the descriptor isn't an object", () => {
    expect(parsePr(null).kind).toBe("malformed");
    expect(parsePr("w1").kind).toBe("malformed");
  });

  it("allows unknown extra fields", () => {
    const input = {
      ...descriptor({
        featuresEnabled: true,
        refreshedAt: null,
        somethingNew: { nested: true },
        pullRequest: pullRequest({ mergeable: "WHATEVER", github: { anything: 1 }, futureField: [1] }),
      }),
      forgeRuntime: {},
    };
    expect(ok(input).number).toBe(412);
  });
});

describe("parsePr: merge gates", () => {
  it("reads the review decision", () => {
    expect(ok(withPr({ reviewDecision: "approved" })).review).toBe("approved");
    expect(ok(withPr({ reviewDecision: "changes_requested" })).review).toBe("changes_requested");
    expect(ok(withPr({ reviewDecision: "pending" })).review).toBe("pending");
    expect(ok(withPr({ reviewDecision: null })).review).toBeNull();
    expect(ok(withPr()).review).toBeNull();
  });

  it("reads an unknown review decision as none", () => {
    expect(ok(withPr({ reviewDecision: "dismissed" })).review).toBeNull();
  });

  it("reads mergeable: absent is null, an unknown value is UNKNOWN as Paseo's catch", () => {
    expect(ok(withPr()).mergeable).toBeNull();
    expect(ok(withPr({ mergeable: "MERGEABLE" })).mergeable).toBe("MERGEABLE");
    expect(ok(withPr({ mergeable: "CONFLICTING" })).mergeable).toBe("CONFLICTING");
    expect(ok(withPr({ mergeable: "UNKNOWN" })).mergeable).toBe("UNKNOWN");
    expect(ok(withPr({ mergeable: "BLOCKED" })).mergeable).toBe("UNKNOWN");
    expect(ok(withPr({ mergeable: null })).mergeable).toBeNull();
  });

  it("reads the base branch, null when absent", () => {
    expect(ok(withPr({ baseRefName: "develop" })).baseRef).toBe("develop");
    expect(ok(withPr({ baseRefName: undefined })).baseRef).toBeNull();
    expect(parsePr(withPr({ baseRefName: 3 })).kind).toBe("malformed");
  });

  it("reads the head branch, null when absent", () => {
    expect(ok(withPr({ headRefName: "feat/rates" })).headRef).toBe("feat/rates");
    expect(ok(withPr({ headRefName: undefined })).headRef).toBeNull();
    expect(parsePr(withPr({ headRefName: 3 })).kind).toBe("malformed");
  });

  it("lists failing check names in descriptor order without repeats", () => {
    const checks = [
      { name: "lint", status: "failure", url: null },
      { name: "build", status: "success", url: null },
      { name: "test", status: "failure", url: null },
      { name: "lint", status: "failure", url: null },
      { status: "failure", url: null },
    ];
    expect(ok(withPr({ checks })).failing).toEqual(["lint", "test"]);
    expect(ok(withPr({ checksStatus: "failure" })).failing).toEqual([]);
    expect(parsePr(withPr({ checks: [{ name: 3, status: "failure" }] })).kind).toBe("malformed");
  });
});

describe("samePr: merge gates", () => {
  const base = ok(withPr());
  it("tells apart each new field", () => {
    expect(samePr(base, ok(withPr()))).toBe(true);
    expect(samePr(base, ok(withPr({ reviewDecision: "approved" })))).toBe(false);
    expect(samePr(base, ok(withPr({ mergeable: "CONFLICTING" })))).toBe(false);
    expect(samePr(base, ok(withPr({ baseRefName: "develop" })))).toBe(false);
    expect(samePr(base, ok(withPr({ headRefName: "other" })))).toBe(false);
    const failing = (names: string[]) =>
      ok(withPr({ checks: names.map((name) => ({ name, status: "failure", url: null })) }));
    expect(samePr(failing(["a"]), failing(["a"]))).toBe(true);
    expect(samePr(failing(["a"]), failing(["b"]))).toBe(false);
    expect(samePr(failing(["a"]), failing(["a", "b"]))).toBe(false);
  });
});

describe("CI summary", () => {
  const ci = (fields: Record<string, unknown>) => ok(withPr(fields)).ci;

  it("fails when any check fails", () => {
    expect(ci({ checks: [check("success"), check("failure"), check("pending")] })).toEqual({
      state: "failed",
      counts: { passing: 1, failing: 1, running: 1 },
    });
  });

  it("passes when every check is terminal", () => {
    expect(ci({ checks: [check("success"), check("skipped"), check("cancelled")] })).toEqual({
      state: "passed",
      counts: { passing: 1, failing: 0, running: 0 },
    });
  });

  it("runs while some checks are pending", () => {
    expect(ci({ checks: [check("success"), check("success"), check("pending")] })).toEqual({
      state: "running",
      counts: { passing: 2, failing: 0, running: 1 },
    });
  });

  it("treats an unknown check status as pending, as Paseo does", () => {
    expect(ci({ checks: [check("queued")] })).toEqual({
      state: "running",
      counts: { passing: 0, failing: 0, running: 1 },
    });
  });

  it("falls back to checksStatus without counts", () => {
    expect(ci({ checksStatus: "success" })).toEqual({ state: "passed", counts: null });
    expect(ci({ checksStatus: "failure" })).toEqual({ state: "failed", counts: null });
    expect(ci({ checksStatus: "pending", checks: [] })).toEqual({ state: "running", counts: null });
  });

  it("treats an unknown checksStatus as running instead of malformed", () => {
    expect(parsePr(withPr({ checksStatus: "neutral" })).kind).toBe("ok");
    expect(ci({ checksStatus: "neutral" })).toEqual({ state: "running", counts: null });
    expect(parsePr(withPr({ checksStatus: 3 })).kind).toBe("malformed");
  });

  it("is null for none or absent", () => {
    expect(ci({ checksStatus: "none" })).toBeNull();
    expect(ci({ checksStatus: null })).toBeNull();
    expect(ci({})).toBeNull();
  });
});

describe("text", () => {
  const pr = (fields: Partial<PrInfo> = {}): PrInfo => ({
    number: 412,
    url: "https://github.com/o/r/pull/412",
    title: "Carrier rate import",
    state: "draft",
    ci: null,
    review: null,
    mergeable: null,
    baseRef: null,
    headRef: null,
    failing: [],
    ...fields,
  });

  it("titles the badge with number, state and PR title", () => {
    expect(prTooltip(pr())).toBe("#412 · Draft\nCarrier rate import");
    expect(prTooltip(pr({ state: "open" }))).toBe("#412 · Open\nCarrier rate import");
  });

  it("lists non-zero CI counts, failing then running then passing", () => {
    expect(
      ciTooltip({ state: "failed", counts: { passing: 2, failing: 1, running: 0 } }),
    ).toBe("1 failing, 2 passing");
    expect(
      ciTooltip({ state: "running", counts: { passing: 2, failing: 0, running: 1 } }),
    ).toBe("1 running, 2 passing");
  });

  it("names the checks when only one kind is present", () => {
    expect(ciTooltip({ state: "passed", counts: { passing: 3, failing: 0, running: 0 } })).toBe(
      "3 checks passing",
    );
    expect(ciTooltip({ state: "failed", counts: { passing: 0, failing: 1, running: 0 } })).toBe(
      "1 check failing",
    );
  });

  it("falls back to a state sentence without counts", () => {
    expect(ciTooltip({ state: "passed", counts: null })).toBe("Checks passing");
    expect(ciTooltip({ state: "failed", counts: null })).toBe("Checks failing");
    expect(ciTooltip({ state: "running", counts: null })).toBe("Checks running");
    // Every check skipped: terminal, nothing counted.
    expect(ciTooltip({ state: "passed", counts: { passing: 0, failing: 0, running: 0 } })).toBe(
      "Checks passing",
    );
  });

  it("extends the row's accessible label", () => {
    expect(prAccessibility(pr())).toBe(", pull request 412 draft");
    expect(
      prAccessibility(
        pr({ state: "open", ci: { state: "passed", counts: { passing: 3, failing: 0, running: 0 } } }),
      ),
    ).toBe(", pull request 412 open, 3 checks passing");
  });

  it("searches by #N, so #412 and 412 both match", () => {
    expect(prSearchText(pr())).toBe("#412");
    expect(prNumberMatches(pr(), ["#412"])).toBe(true);
    expect(prNumberMatches(pr(), ["412"])).toBe(true);
    expect(prNumberMatches(pr(), ["docksnap", "41"])).toBe(true);
    expect(prNumberMatches(pr(), ["docksnap"])).toBe(false);
    expect(prNumberMatches(pr(), [])).toBe(false);
  });
});

describe("glyphs and colours", () => {
  const dark = {
    surface0: "#181B1A",
    foregroundMuted: "#999",
    statusSuccess: "#0f0",
    statusDanger: "#f00",
  };
  const light = { ...dark, surface0: "#ffffff" };

  it("maps each state to Paseo's glyph", () => {
    expect(prGlyph("open")).toBe("GitPullRequest");
    expect(prGlyph("draft")).toBe("GitPullRequestDraft");
    expect(prGlyph("merged")).toBe("GitMerge");
    expect(prGlyph("closed")).toBe("GitPullRequestClosed");
  });

  it("colours merged by theme brightness", () => {
    expect(prColor("merged", dark)).toBe(MERGED_COLORS.dark);
    expect(prColor("merged", light)).toBe(MERGED_COLORS.light);
    expect(MERGED_COLORS).toEqual({ dark: "#a890d5", light: "#7347af" });
    expect(prColor("open", dark)).toBe("#0f0");
    expect(prColor("draft", dark)).toBe("#999");
    expect(prColor("closed", dark)).toBe("#f00");
  });
});

describe("host feed", () => {
  const K = (id: string) => JSON.stringify(["mac", id]);

  it("keys entries by workspace ref key and records malformed workspaces", () => {
    const host = snapshotHost("mac", [
      withPr({}, "w1"),
      descriptor(null, "w2"),
      withPr({ state: 3 }, "w3"),
    ]);
    expect([...host.prs.keys()]).toEqual([K("w1")]);
    expect([...host.malformed]).toEqual([K("w3")]);
  });

  it("counts a descriptor without an id as malformed", () => {
    expect(snapshotHost("mac", [{ githubRuntime: null }]).malformed.size).toBe(1);
  });

  it("clears a malformed mark once the workspace parses", () => {
    const host = snapshotHost("mac", [withPr({ state: 3 }, "w1")]);
    const fixed = upsertHost(host, "mac", withPr({}, "w1"));
    expect(fixed.malformed.size).toBe(0);
    expect(fixed.prs.get(K("w1"))?.number).toBe(412);
  });

  it("keeps an unchanged entry's identity, so its row doesn't re-render", () => {
    const host = snapshotHost("mac", [withPr({}, "w1")]);
    const again = upsertHost(host, "mac", withPr({}, "w1"));
    expect(again).toBe(host);
    const changed = upsertHost(host, "mac", withPr({ isDraft: true }, "w1"));
    expect(changed.prs.get(K("w1"))?.state).toBe("draft");
  });

  it("applies upsert and remove updates", () => {
    let host: HostPrs = EMPTY_HOST;
    host = applyUpdate(host, "mac", { kind: "upsert", workspace: withPr({}, "w1") });
    expect(host.prs.has(K("w1"))).toBe(true);
    host = applyUpdate(host, "mac", { kind: "upsert", workspace: descriptor(null, "w1") });
    expect(host.prs.has(K("w1"))).toBe(false);
    host = applyUpdate(host, "mac", { kind: "upsert", workspace: withPr({ url: 1 }, "w2") });
    expect(host.malformed.has(K("w2"))).toBe(true);
    host = applyUpdate(host, "mac", { kind: "remove", id: "w2" });
    expect(host.malformed.size).toBe(0);
  });

  it("trims workspace ids the way the app normalizes them", () => {
    let host = snapshotHost("mac", [withPr({}, " w1 "), withPr({ state: 3 }, "w2\n")]);
    expect([...host.prs.keys()]).toEqual([K("w1")]);
    expect([...host.malformed]).toEqual([K("w2")]);
    host = applyUpdate(host, "mac", { kind: "remove", id: "  w1" });
    expect(host.prs.size).toBe(0);
    host = removeFromHost(host, "mac", "w2 ");
    expect(host.malformed.size).toBe(0);
    expect(updateWorkspaceId({ kind: "remove", id: " w1 " })).toBe("w1");
    expect(updateWorkspaceId({ kind: "upsert", workspace: withPr({}, "\tw2") })).toBe("w2");
  });

  it("keeps a blank id as it is, as the app does", () => {
    const host = snapshotHost("mac", [withPr({}, "  ")]);
    expect([...host.prs.keys()]).toEqual([K("  ")]);
    expect(updateWorkspaceId({ kind: "remove", id: "  " })).toBe("  ");
  });

  it("ignores updates it doesn't know", () => {
    const host = snapshotHost("mac", [withPr({}, "w1")]);
    expect(applyUpdate(host, "mac", { kind: "rename" })).toBe(host);
    expect(applyUpdate(host, "mac", null)).toBe(host);
  });
});

describe("feed status", () => {
  it("prefers schema changed over connection lost", () => {
    expect(feedError({ malformed: true, failing: true })).toBe("schema");
    expect(feedError({ malformed: false, failing: true })).toBe("connection");
    expect(feedError({ malformed: false, failing: false })).toBeNull();
  });

  it("starts a new episode when the error kind changes or fails again after a recovery", () => {
    const start = { error: null, episode: 0, last: null };
    expect(nextFeedStatus(start, null)).toBe(start);
    const failed = nextFeedStatus(start, "connection");
    expect(failed).toEqual({ error: "connection", episode: 1, last: "connection" });
    expect(nextFeedStatus(failed, "connection")).toBe(failed);
    const recovered = nextFeedStatus(failed, null);
    expect(nextFeedStatus(recovered, "connection").episode).toBe(2);
    expect(nextFeedStatus(failed, "schema").episode).toBe(2);
  });

  it("keeps the episode when an error returns after a clear that wasn't a recovery", () => {
    const failed = nextFeedStatus({ error: null, episode: 0, last: null }, "schema");
    const offline = nextFeedStatus(failed, null, false);
    expect(offline.error).toBeNull();
    expect(nextFeedStatus(offline, "schema").episode).toBe(1);
    expect(nextFeedStatus(offline, "connection").episode).toBe(2);
  });

  it("backs off from 2 s doubling to 60 s", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 20].map(retryDelay)).toEqual([
      2000, 4000, 8000, 16000, 32000, 60000, 60000, 60000,
    ]);
  });
});

describe("feed store", () => {
  const K = (host: string, id: string) => JSON.stringify([host, id]);
  const loaded = () => {
    const store = createPrFeedStore();
    store.setHost("mac", snapshotHost("mac", [withPr({}, "w1"), withPr({ number: 7 }, "w2")]));
    store.setHost("pi", snapshotHost("pi", [withPr({ number: 9 }, "w3")]));
    return store;
  };

  it("tells whether a host's raw feed lists a workspace, PR or not", () => {
    const store = loaded();
    store.setHost("mac", snapshotHost("mac", [withPr({}, "w1"), descriptor(null, "w4")]));
    expect(feedLists(store, K("mac", "w1"))).toBe(true);
    expect(feedLists(store, K("mac", "w4"))).toBe(true);
    expect(feedLists(store, K("mac", "w2"))).toBe(false);
    expect(feedLists(store, K("linux", "w1"))).toBe(false);
    expect(feedLists(store, "not-a-ref")).toBe(false);
  });

  it("signs which hosts have loaded, so a memo reruns when one flips", () => {
    const store = loaded();
    expect(loadedSignature(store, ["pi", "mac", "linux"])).toBe("");
    store.setLoaded("pi", true);
    store.setLoaded("mac", true);
    expect(loadedSignature(store, ["pi", "mac", "linux"])).toBe(loadedSignature(store, ["linux", "mac", "pi"]));
    const both = loadedSignature(store, ["pi", "mac", "linux"]);
    store.setLoaded("pi", false);
    expect(loadedSignature(store, ["pi", "mac", "linux"])).not.toBe(both);
  });

  it("merges every host's PRs by workspace ref key", () => {
    const store = loaded();
    expect(store.pr(K("mac", "w1"))?.number).toBe(412);
    expect(store.pr(K("pi", "w3"))?.number).toBe(9);
    expect(store.pr(K("pi", "w1"))).toBeNull();
    expect([...store.searchText()]).toEqual([
      [K("mac", "w1"), "#412"],
      [K("mac", "w2"), "#7"],
      [K("pi", "w3"), "#9"],
    ]);
  });

  it("keeps other rows' entries when one PR changes", () => {
    const store = loaded();
    const before = store.pr(K("mac", "w2"));
    const host = upsertHost(store.host("mac"), "mac", withPr({ isDraft: true }, "w1"));
    store.setHost("mac", host);
    expect(store.pr(K("mac", "w1"))?.state).toBe("draft");
    expect(store.pr(K("mac", "w2"))).toBe(before);
  });

  it("keeps the search map's identity until a PR number changes", () => {
    const store = loaded();
    const text = store.searchText();
    const mac = () => store.host("mac");
    store.setHost("mac", upsertHost(mac(), "mac", withPr({ checksStatus: "pending" }, "w1")));
    store.setHost("mac", upsertHost(mac(), "mac", withPr({ title: "renamed", isDraft: true }, "w1")));
    expect(store.searchText()).toBe(text);
    store.setHost("mac", upsertHost(mac(), "mac", withPr({ number: 413 }, "w1")));
    const renumbered = store.searchText();
    expect(renumbered).not.toBe(text);
    expect(renumbered.get(K("mac", "w1"))).toBe("#413");
    store.setHost("mac", upsertHost(mac(), "mac", descriptor(null, "w2")));
    expect(store.searchText()).not.toBe(renumbered);
    expect(store.searchText().has(K("mac", "w2"))).toBe(false);
  });

  it("notifies only when something changed", () => {
    const store = loaded();
    let calls = 0;
    const off = store.subscribe(() => {
      calls += 1;
    });
    store.setHost("mac", store.host("mac"));
    store.setFailing("mac", false);
    expect(calls).toBe(0);
    store.setFailing("mac", true);
    expect(calls).toBe(1);
    off();
    store.setFailing("mac", false);
    expect(calls).toBe(1);
  });

  it("drops every badge and PR search on all hosts while one host fails", () => {
    const store = loaded();
    store.setFailing("pi", true);
    expect(store.status().error).toBe("connection");
    expect(store.pr(K("mac", "w1"))).toBeNull();
    expect(store.searchText().size).toBe(0);
    store.setFailing("pi", false);
    expect(store.status().error).toBeNull();
    expect(store.pr(K("mac", "w1"))?.number).toBe(412);
  });

  it("reports schema changed over connection lost", () => {
    const store = loaded();
    store.setFailing("pi", true);
    store.setHost("mac", upsertHost(store.host("mac"), "mac", withPr({ state: 3 }, "w2")));
    expect(store.status().error).toBe("schema");
    expect(store.pr(K("mac", "w1"))).toBeNull();
  });

  it("treats a host going offline as no error and forgets its PRs", () => {
    const store = loaded();
    store.setFailing("pi", true);
    store.dropHost("pi");
    expect(store.status().error).toBeNull();
    expect(store.pr(K("pi", "w3"))).toBeNull();
    expect(store.pr(K("mac", "w1"))?.number).toBe(412);
  });

  it("turns a render crash into connection lost", () => {
    const store = loaded();
    store.crash();
    expect(store.status().error).toBe("connection");
    expect(store.pr(K("mac", "w1"))).toBeNull();
  });

  it("hides a dismissed bar until the error kind changes", () => {
    const store = loaded();
    store.setFailing("pi", true);
    expect(store.bar()).toBe("connection");
    store.dismiss();
    expect(store.bar()).toBeNull();
    expect(store.status().error).toBe("connection");
    store.setHost("mac", upsertHost(store.host("mac"), "mac", withPr({ state: 3 }, "w2")));
    expect(store.bar()).toBe("schema");
  });

  it("shows the bar again after a recovery followed by a new failure", () => {
    const store = loaded();
    store.setFailing("pi", true);
    store.dismiss();
    store.setFailing("pi", true);
    expect(store.bar()).toBeNull();
    store.setFailing("pi", false);
    expect(store.bar()).toBeNull();
    store.setFailing("pi", true);
    expect(store.bar()).toBe("connection");
  });

  it("keeps a dismissed bar hidden when its host goes offline and returns with the same error", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", withPr({ state: 3 }, "w2")));
    store.dismiss();
    store.dropHost("mac");
    expect(store.bar()).toBeNull();
    store.setHost("mac", snapshotHost("mac", [withPr({ state: 3 }, "w2")]));
    expect(store.status().error).toBe("schema");
    expect(store.bar()).toBeNull();
    store.setFailing("pi", true);
    store.dismiss();
    store.dropHost("pi");
    store.setFailing("pi", true);
    expect(store.bar()).toBeNull();
  });

  it("shows the bar again when a malformed entry is fixed and later breaks", () => {
    const store = loaded();
    const broken = () =>
      store.setHost("mac", upsertHost(store.host("mac"), "mac", withPr({ state: 3 }, "w2")));
    broken();
    store.dismiss();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", withPr({}, "w2")));
    expect(store.status().error).toBeNull();
    broken();
    expect(store.bar()).toBe("schema");
  });

  it("shows the bar again when the kind changes after an offline cycle", () => {
    const store = loaded();
    store.setFailing("pi", true);
    store.dismiss();
    store.dropHost("pi");
    store.setHost("mac", upsertHost(store.host("mac"), "mac", withPr({ state: 3 }, "w2")));
    expect(store.bar()).toBe("schema");
  });

  it("ignores a dismiss while healthy", () => {
    const store = loaded();
    store.dismiss();
    store.setFailing("pi", true);
    expect(store.bar()).toBe("connection");
  });
});

describe("PR family: unknown", () => {
  const K = (id: string) => JSON.stringify(["mac", id]);
  const store = (host: HostPrs) => ({ host: (serverId: string) => (serverId === "mac" ? host : EMPTY_HOST) });

  it("reads a PR as unknown without a runtime, with features off, or with a forge error", () => {
    const host = snapshotHost("mac", [
      withPr({}, "known"),
      descriptor({ featuresEnabled: true, pullRequest: null }, "none"),
      descriptor(null, "null"),
      { id: "absent", projectId: "p1", name: "absent", status: "done" },
      descriptor({ featuresEnabled: false, pullRequest: null }, "off"),
      descriptor({ featuresEnabled: true, pullRequest: null, error: { message: "rate limited" } }, "error"),
    ]);
    const known = (id: string) => prKnown(store(host), K(id));
    expect(known("known")).toBe(true);
    expect(known("none")).toBe(true);
    expect(known("null")).toBe(false);
    expect(known("absent")).toBe(false);
    expect(known("off")).toBe(false);
    expect(known("error")).toBe(false);
  });

  it("keeps the badge as it was: a PR beside a forge error still shows", () => {
    const host = snapshotHost("mac", [
      descriptor({ featuresEnabled: true, pullRequest: pullRequest(), error: { message: "x" } }, "w1"),
    ]);
    expect(host.prs.get(K("w1"))?.number).toBe(412);
    expect(prKnown(store(host), K("w1"))).toBe(false);
  });

  it("follows updates and removes", () => {
    let host = snapshotHost("mac", [withPr({}, "w1")]);
    host = upsertHost(host, "mac", descriptor({ featuresEnabled: false }, "w1"));
    expect(prKnown(store(host), K("w1"))).toBe(false);
    host = upsertHost(host, "mac", withPr({}, "w1"));
    expect(prKnown(store(host), K("w1"))).toBe(true);
    host = upsertHost(host, "mac", descriptor(null, "w1"));
    host = removeFromHost(host, "mac", "w1");
    expect(host.prUnknown.size).toBe(0);
  });
});
