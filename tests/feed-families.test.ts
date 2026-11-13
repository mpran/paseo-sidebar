import { describe, expect, it } from "vitest";
import {
  QUEUE_BAR_ORDER,
  QUEUE_FEED_MESSAGES,
  createPrFeedStore,
  pruneHost,
  removeFromHost,
  snapshotHost,
  upsertHost,
  upsertPage,
} from "../shared/pr";

const K = (host: string, id: string) => JSON.stringify([host, id]);

const workspace = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  projectId: "p1",
  name: id,
  status: "done",
  githubRuntime: {
    pullRequest: {
      number: 412,
      url: "https://github.com/o/r/pull/412",
      title: "Rates",
      state: "open",
      isMerged: false,
    },
  },
  gitRuntime: { isDirty: true, aheadOfOrigin: 2 },
  ...fields,
});

const badPr = (id: string) => workspace(id, { githubRuntime: { pullRequest: "412" } });
const badGit = (id: string) => workspace(id, { gitRuntime: "dirty" });

describe("host state: git family", () => {
  it("keeps git info by workspace key next to the PR", () => {
    const host = snapshotHost("mac", [workspace("w1"), workspace("w2", { gitRuntime: null })]);
    expect(host.git.get(K("mac", "w1"))).toEqual({ runtime: { dirty: true, ahead: 2, aheadOfBase: null, branch: null }, scripts: [] });
    expect(host.git.get(K("mac", "w2"))).toEqual({ runtime: null, scripts: [] });
    expect(host.prs.get(K("mac", "w1"))?.number).toBe(412);
  });

  it("tracks malformed keys per family", () => {
    const host = snapshotHost("mac", [workspace("w1"), badPr("w2"), badGit("w3")]);
    expect([...host.malformed]).toEqual([K("mac", "w2")]);
    expect([...host.gitMalformed]).toEqual([K("mac", "w3")]);
    // A broken PR leaves git usable and the other way round.
    expect(host.git.has(K("mac", "w2"))).toBe(true);
    expect(host.prs.has(K("mac", "w3"))).toBe(true);
  });

  it("marks both families for a descriptor without an id", () => {
    const host = snapshotHost("mac", [{ gitRuntime: null }]);
    expect(host.malformed.size).toBe(1);
    expect(host.gitMalformed.size).toBe(1);
  });

  it("returns the same host when nothing either family shows changed", () => {
    const host = snapshotHost("mac", [workspace("w1")]);
    expect(upsertHost(host, "mac", workspace("w1"))).toBe(host);
    const dirtier = upsertHost(host, "mac", workspace("w1", { gitRuntime: { isDirty: false, aheadOfOrigin: 2 } }));
    expect(dirtier).not.toBe(host);
    expect(dirtier.prs.get(K("mac", "w1"))).toBe(host.prs.get(K("mac", "w1")));
    expect(dirtier.git.get(K("mac", "w1"))?.runtime?.dirty).toBe(false);
  });

  it("keeps unchanged git entries' identity across a snapshot", () => {
    const host = snapshotHost("mac", [workspace("w1")]);
    const again = snapshotHost("mac", [workspace("w1")], host);
    expect(again.git.get(K("mac", "w1"))).toBe(host.git.get(K("mac", "w1")));
  });

  it("clears a git malformed mark once the workspace parses", () => {
    const host = snapshotHost("mac", [badGit("w1")]);
    const fixed = upsertHost(host, "mac", workspace("w1"));
    expect(fixed.gitMalformed.size).toBe(0);
    expect(fixed.git.has(K("mac", "w1"))).toBe(true);
  });

  it("prunes and removes both families", () => {
    const host = snapshotHost("mac", [workspace("w1"), badGit("w2")]);
    const pruned = pruneHost(host, new Set([K("mac", "w1")]));
    expect([...pruned.git.keys()]).toEqual([K("mac", "w1")]);
    expect(pruned.gitMalformed.size).toBe(0);
    const removed = removeFromHost(pruned, "mac", "w1");
    expect(removed.git.size).toBe(0);
    expect(removed.prs.size).toBe(0);
  });

  it("leaves skipped keys alone in a page", () => {
    const host = snapshotHost("mac", [workspace("w1")]);
    const page = upsertPage(host, "mac", [badGit("w1")], new Set([K("mac", "w1")]));
    expect(page.host).toBe(host);
  });
});

describe("feed store: families", () => {
  const loaded = () => {
    const store = createPrFeedStore();
    store.setHost("mac", snapshotHost("mac", [workspace("w1"), workspace("w2")]));
    return store;
  };

  it("reads git per workspace and as a map", () => {
    const store = loaded();
    expect(store.git(K("mac", "w1"))?.runtime).toEqual({ dirty: true, ahead: 2, aheadOfBase: null, branch: null });
    expect(store.gits().size).toBe(2);
    expect(store.prs().size).toBe(2);
    expect(store.health()).toEqual({ pr: true, git: true });
  });

  it("keeps the maps' identity until an entry changes", () => {
    const store = loaded();
    const prs = store.prs();
    const gits = store.gits();
    store.setFailing("mac", false);
    expect(store.prs()).toBe(prs);
    expect(store.gits()).toBe(gits);
  });

  it("keeps the PR map and doesn't call PR listeners when only git changes", () => {
    const store = loaded();
    const prs = store.prs();
    const gits = store.gits();
    let all = 0;
    let pr = 0;
    store.subscribe(() => {
      all += 1;
    });
    store.subscribePr(() => {
      pr += 1;
    });
    store.setHost("mac", upsertHost(store.host("mac"), "mac", workspace("w1", { gitRuntime: { isDirty: false, aheadOfOrigin: 0 } })));
    expect(store.gits()).not.toBe(gits);
    expect(store.prs()).toBe(prs);
    expect(all).toBe(1);
    expect(pr).toBe(0);
    const merged = workspace("w1", {
      githubRuntime: {
        pullRequest: { number: 412, url: "https://github.com/o/r/pull/412", title: "Rates", state: "merged", isMerged: true },
      },
    });
    store.setHost("mac", upsertHost(store.host("mac"), "mac", merged));
    expect(store.prs()).not.toBe(prs);
    expect(pr).toBe(1);
  });

  it("drops only the PR family on a PR schema error", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badPr("w2")));
    expect(store.health()).toEqual({ pr: false, git: true });
    expect(store.pr(K("mac", "w1"))).toBeNull();
    expect(store.prs().size).toBe(0);
    expect(store.git(K("mac", "w1"))).not.toBeNull();
    expect(store.bar()).toBe("schema");
  });

  it("drops only the git family on a git schema error, and the PR bar ignores it", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badGit("w2")));
    expect(store.health()).toEqual({ pr: true, git: false });
    expect(store.git(K("mac", "w1"))).toBeNull();
    expect(store.gits().size).toBe(0);
    expect(store.pr(K("mac", "w1"))?.number).toBe(412);
    expect(store.bar()).toBeNull();
    expect(store.barFor(QUEUE_BAR_ORDER.ship)).toBe("gitSchema");
  });

  it("drops both families while a host's connection fails", () => {
    const store = loaded();
    store.setFailing("mac", true);
    expect(store.health()).toEqual({ pr: false, git: false });
    expect(store.barFor(QUEUE_BAR_ORDER.ship)).toBe("connection");
    expect(store.bar()).toBe("connection");
  });

  it("orders errors by mode: Ship PR then git, Cleanup git then PR, schema over connection", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badPr("w1")));
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badGit("w2")));
    store.setFailing("mac", true);
    expect(store.barFor(QUEUE_BAR_ORDER.ship)).toBe("prSchema");
    expect(store.barFor(QUEUE_BAR_ORDER.runs)).toBe("prSchema");
    expect(store.barFor(QUEUE_BAR_ORDER.cleanup)).toBe("gitSchema");
    expect(store.barFor(QUEUE_BAR_ORDER.catchup)).toBe("prSchema");
  });

  it("shows Catch up no git error", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badGit("w2")));
    expect(store.barFor(QUEUE_BAR_ORDER.catchup)).toBeNull();
  });

  it("hides the dismissed error's family until it changes", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badGit("w2")));
    store.dismiss(QUEUE_BAR_ORDER.ship);
    expect(store.barFor(QUEUE_BAR_ORDER.ship)).toBeNull();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badPr("w1")));
    expect(store.barFor(QUEUE_BAR_ORDER.ship)).toBe("prSchema");
  });

  it("dismisses a connection error for every mode", () => {
    const store = loaded();
    store.setFailing("mac", true);
    store.dismiss();
    expect(store.bar()).toBeNull();
    expect(store.barFor(QUEUE_BAR_ORDER.cleanup)).toBeNull();
    store.setFailing("mac", false);
    store.setFailing("mac", true);
    expect(store.barFor(QUEUE_BAR_ORDER.cleanup)).toBe("connection");
  });

  it("doesn't let a dismissed PR bar hide a git error never shown", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badPr("w1")));
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badGit("w2")));
    store.dismiss();
    expect(store.bar()).toBeNull();
    expect(store.barFor(QUEUE_BAR_ORDER.cleanup)).toBe("gitSchema");
  });

  it("shows the next error in Ship and Runs order once the first is dismissed", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badPr("w1")));
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badGit("w2")));
    store.dismiss(QUEUE_BAR_ORDER.ship);
    expect(store.barFor(QUEUE_BAR_ORDER.ship)).toBe("gitSchema");
    expect(store.barFor(QUEUE_BAR_ORDER.runs)).toBe("gitSchema");
    store.dismiss(QUEUE_BAR_ORDER.ship);
    expect(store.barFor(QUEUE_BAR_ORDER.ship)).toBeNull();
    expect(store.barFor(QUEUE_BAR_ORDER.cleanup)).toBeNull();
  });

  it("keeps the Folders bar hidden after its PR schema error is dismissed and the git family loses its connection", () => {
    const store = loaded();
    store.setHost("mac", upsertHost(store.host("mac"), "mac", badPr("w1")));
    store.dismiss();
    store.setFailing("mac", true);
    expect(store.bar()).toBeNull();
  });

  it("has the queue bar texts", () => {
    expect(QUEUE_FEED_MESSAGES).toEqual({
      prSchema:
        "PR and CI status unavailable: Paseo’s workspace data changed. The rest of this view still works.",
      gitSchema:
        "Git and script status unavailable: Paseo’s workspace data changed. Archive suggestions are off.",
      connection:
        "PR, git and script status unavailable: lost the connection to Paseo’s workspace data. The rest of this view still works.",
    });
  });
});
