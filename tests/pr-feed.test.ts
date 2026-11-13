import { describe, expect, it } from "vitest";
import { type PrFeedStore, createPrFeedStore } from "../shared/pr";
import {
  type FeedObserver,
  type FeedPage,
  type FeedQuery,
  type FeedSubscription,
  createHostFeedController,
  hostGone,
} from "../shared/pr-feed";

const withPr = (id: string, number = 1, fields: Record<string, unknown> = {}) => ({
  id,
  githubRuntime: {
    pullRequest: {
      number,
      url: `https://github.com/mpran/docksnap/pull/${number}`,
      title: id,
      state: "open",
      isMerged: false,
      ...fields,
    },
  },
});

const page = (entries: unknown[], nextCursor: string | null = null): FeedPage => ({
  entries,
  pageInfo: { hasMore: nextCursor !== null, nextCursor },
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

class FakeSubscription implements FeedSubscription {
  observer: FeedObserver | null = null;
  released = false;
  subscribe(observer: FeedObserver): () => void {
    this.observer = observer;
    return () => {
      this.observer = null;
    };
  }
  release(): Promise<void> {
    this.released = true;
    return Promise.resolve();
  }
  snapshot(value: FeedPage): void {
    this.observer?.snapshot(value);
  }
  update(payload: unknown): void {
    this.observer?.update({ type: "workspace_update", payload });
  }
}

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

function harness() {
  const store = createPrFeedStore();
  const writes: string[] = [];
  const recorded: PrFeedStore = {
    ...store,
    setHost(serverId, host) {
      writes.push("setHost");
      store.setHost(serverId, host);
    },
    setFailing(serverId, failing) {
      writes.push(`setFailing:${failing}`);
      store.setFailing(serverId, failing);
    },
    dropHost(serverId) {
      writes.push("dropHost");
      store.dropHost(serverId);
    },
  };
  const opens: { query: FeedQuery; result: Deferred<FeedSubscription> }[] = [];
  const lists: { query: FeedQuery; result: Deferred<FeedPage> }[] = [];
  const timers: { run: () => void; ms: number; cleared: boolean }[] = [];
  const feed = createHostFeedController({
    serverId: "mac",
    store: recorded,
    subscribe(query) {
      const result = deferred<FeedSubscription>();
      opens.push({ query, result });
      return result.promise;
    },
    list(query) {
      const result = deferred<FeedPage>();
      lists.push({ query, result });
      return result.promise;
    },
    setTimeout(run, ms) {
      const timer = { run, ms, cleared: false };
      timers.push(timer);
      return timer;
    },
    clearTimeout(timer) {
      (timer as { cleared: boolean }).cleared = true;
    },
  });
  const K = (id: string) => JSON.stringify(["mac", id]);
  /** Opens the subscription on the latest open call and returns it. */
  const connect = async () => {
    const subscription = new FakeSubscription();
    opens.at(-1)?.result.resolve(subscription);
    await flush();
    return subscription;
  };
  /** Fires the latest pending timer. */
  const tick = async () => {
    const timer = timers.filter((t) => !t.cleared).at(-1);
    if (!timer) throw new Error("no timer");
    timer.cleared = true;
    timer.run();
    await flush();
    return timer.ms;
  };
  const numbers = () =>
    [...store.host("mac").prs].map(([key, pr]) => [JSON.parse(key)[1], pr.number]);
  return { store, writes, opens, lists, timers, feed, K, connect, tick, numbers };
}

describe("host feed controller", () => {
  it("opens a subscribed list with background workspaces and loads every page", async () => {
    const h = harness();
    h.feed.start();
    expect(h.opens[0]?.query).toEqual({ includeBackground: true, page: { limit: 200 } });
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    expect(h.lists[0]?.query).toEqual({
      includeBackground: true,
      page: { limit: 200, cursor: "c2" },
    });
    h.lists[0]?.result.resolve(page([withPr("w2", 2)]));
    await flush();
    expect(h.numbers()).toEqual([
      ["w1", 1],
      ["w2", 2],
    ]);
    expect(h.store.status().error).toBeNull();
  });

  it("marks the host loaded after the last page of its first snapshot, not before", async () => {
    const h = harness();
    expect(h.store.loaded("mac")).toBe(false);
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    expect(h.store.loaded("mac")).toBe(false);
    h.lists[0]?.result.resolve(page([withPr("w2", 2)]));
    await flush();
    expect(h.store.loaded("mac")).toBe(true);
    expect(h.store.loaded("pi")).toBe(false);
  });

  it("marks a single-page snapshot loaded and keeps it through updates", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)]));
    expect(h.store.loaded("mac")).toBe(true);
    sub.update({ kind: "upsert", workspace: withPr("w1", 2) });
    expect(h.store.loaded("mac")).toBe(true);
  });

  it("isn't loaded while the host fails, until a full load after the new subscribe", async () => {
    const h = harness();
    h.feed.start();
    let sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)]));
    sub.observer?.error(new Error("socket closed"));
    await flush();
    expect(h.store.loaded("mac")).toBe(false);
    await h.tick();
    sub = await h.connect();
    expect(h.store.loaded("mac")).toBe(false);
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    expect(h.store.loaded("mac")).toBe(false);
    h.lists.at(-1)?.result.resolve(page([]));
    await flush();
    expect(h.store.loaded("mac")).toBe(true);
  });

  it("isn't loaded from the moment its connection goes away, until the reload finishes", async () => {
    const h = harness();
    h.feed.start();
    let sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)]));
    expect(h.store.loaded("mac")).toBe(true);
    sub.observer?.error(new Error("Paseo connection changed; call getPaseoClient again: mac"));
    await flush();
    expect(h.store.status().error).toBeNull();
    expect(h.store.loaded("mac")).toBe(false);
    await h.tick();
    sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)]));
    expect(h.store.loaded("mac")).toBe(true);
  });

  it("forgets that a host loaded when it goes offline", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)]));
    h.feed.dispose();
    expect(h.store.loaded("mac")).toBe(false);
  });

  it("drops a workspace removed before its page loads", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    h.lists[0]?.result.resolve(page([withPr("w2", 2)], "c3"));
    await flush();
    sub.update({ kind: "remove", id: "w3" });
    h.lists[1]?.result.resolve(page([withPr("w3", 3)]));
    await flush();
    expect(h.numbers()).toEqual([
      ["w1", 1],
      ["w2", 2],
    ]);
  });

  it("keeps an update over older page data for the same workspace", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    sub.update({ kind: "upsert", workspace: withPr("w2", 20) });
    h.lists[0]?.result.resolve(page([withPr("w2", 2)]));
    await flush();
    expect(h.numbers()).toEqual([
      ["w1", 1],
      ["w2", 20],
    ]);
  });

  it("drops a superseded snapshot's pages", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "a2"));
    sub.snapshot(page([withPr("w1", 1)], "b2"));
    h.lists[0]?.result.resolve(page([withPr("old", 9)]));
    await flush();
    expect(h.numbers()).toEqual([["w1", 1]]);
    h.lists[1]?.result.resolve(page([withPr("w2", 2)]));
    await flush();
    expect(h.numbers()).toEqual([
      ["w1", 1],
      ["w2", 2],
    ]);
  });

  it("keeps later pages' rows while a new snapshot reloads, then prunes the unseen", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    h.lists[0]?.result.resolve(page([withPr("w2", 2), withPr("gone", 7)]));
    await flush();
    const w2 = h.store.pr(h.K("w2"));
    sub.snapshot(page([withPr("w1", 1)], "d2"));
    expect(h.store.pr(h.K("w2"))).toBe(w2);
    expect(h.store.pr(h.K("gone"))?.number).toBe(7);
    h.lists[1]?.result.resolve(page([withPr("w2", 2)]));
    await flush();
    expect(h.store.pr(h.K("w2"))).toBe(w2);
    expect(h.numbers()).toEqual([
      ["w1", 1],
      ["w2", 2],
    ]);
  });

  it("doesn't flap the schema error when a malformed workspace sits on a later page", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    const broken = withPr("w2", 2, { state: 3 });
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    h.lists[0]?.result.resolve(page([broken]));
    await flush();
    const episode = h.store.status().episode;
    expect(h.store.status().error).toBe("schema");
    sub.snapshot(page([withPr("w1", 1)], "d2"));
    expect(h.store.status().error).toBe("schema");
    h.lists[1]?.result.resolve(page([broken]));
    await flush();
    expect(h.store.status()).toMatchObject({ error: "schema", episode });
  });

  it("prunes on a single-page snapshot", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1), withPr("w2", 2)]));
    sub.snapshot(page([withPr("w2", 2)]));
    expect(h.numbers()).toEqual([["w2", 2]]);
  });

  it("backs off 2 s doubling to 60 s, then resets after a full load", async () => {
    const h = harness();
    h.feed.start();
    const delays: number[] = [];
    for (let attempt = 0; attempt <= 6; attempt += 1) {
      h.opens.at(-1)?.result.reject(new Error("socket closed"));
      await flush();
      expect(h.store.status().error).toBe("connection");
      delays.push(await h.tick());
    }
    expect(delays).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    expect(h.store.status().error).toBe("connection");
    h.lists[0]?.result.resolve(page([]));
    await flush();
    expect(h.store.status().error).toBeNull();
    sub.observer?.error(new Error("socket closed"));
    await flush();
    expect(sub.released).toBe(true);
    expect(await h.tick()).toBe(2000);
  });

  it("fails a page load and releases the subscription", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    h.lists[0]?.result.reject(new Error("timeout"));
    await flush();
    expect(sub.released).toBe(true);
    expect(sub.observer).toBeNull();
    expect(h.store.status().error).toBe("connection");
  });

  it("stops on a repeated page cursor and counts it as a failure", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    h.lists[0]?.result.resolve(page([withPr("w2", 2)], "c3"));
    await flush();
    h.lists[1]?.result.resolve(page([withPr("w3", 3)], "c2"));
    await flush();
    expect(h.lists).toHaveLength(2);
    expect(h.store.status().error).toBe("connection");
    expect(sub.released).toBe(true);
  });

  it("counts more pages without a cursor as a failure", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot({ entries: [withPr("w1", 1)], pageInfo: { hasMore: true, nextCursor: null } });
    await flush();
    expect(h.store.status().error).toBe("connection");
    expect(sub.released).toBe(true);
  });

  it("retries without background workspaces when the daemon refuses them", async () => {
    const h = harness();
    h.feed.start();
    h.opens[0]?.result.reject(new Error("Daemon does not support background workspaces"));
    await flush();
    expect(h.store.status().error).toBeNull();
    expect(await h.tick()).toBe(0);
    expect(h.opens[1]?.query).toEqual({ page: { limit: 200 } });
    const sub = await h.connect();
    sub.snapshot(page([], "c2"));
    expect(h.lists[0]?.query).toEqual({ page: { limit: 200, cursor: "c2" } });
  });

  it("releases a subscription that arrives after dispose and writes nothing more", async () => {
    const h = harness();
    h.feed.start();
    h.feed.dispose();
    expect(h.writes).toEqual(["dropHost"]);
    const sub = await h.connect();
    expect(sub.released).toBe(true);
    expect(sub.observer).toBeNull();
    expect(h.writes).toEqual(["dropHost"]);
  });

  it("ignores pages and errors that land after dispose", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)], "c2"));
    h.feed.dispose();
    const count = h.writes.length;
    h.lists[0]?.result.resolve(page([withPr("w2", 2)]));
    await flush();
    h.lists[0]?.result.reject(new Error("late"));
    await flush();
    expect(h.writes).toHaveLength(count);
    expect(sub.released).toBe(true);
    expect(h.timers.filter((timer) => !timer.cleared)).toHaveLength(0);
  });

  it("clears a pending retry on dispose", async () => {
    const h = harness();
    h.feed.start();
    h.opens[0]?.result.reject(new Error("socket closed"));
    await flush();
    h.feed.dispose();
    expect(h.timers.every((timer) => timer.cleared)).toBe(true);
  });

  it("retries a host that went away without counting it as a failure", async () => {
    const h = harness();
    h.feed.start();
    h.opens[0]?.result.reject(new Error("Paseo connection changed; call getPaseoClient again: mac"));
    await flush();
    expect(h.store.status().error).toBeNull();
    expect(h.writes).not.toContain("setFailing:true");
    expect(await h.tick()).toBe(2000);
    expect(h.opens).toHaveLength(2);
  });

  it("recognises every way a host or its connection goes away", () => {
    for (const message of [
      "Paseo host is disconnected: mac",
      "Unknown Paseo host: mac",
      "Paseo client is released: mac",
      "Paseo connection changed; call getPaseoClient again: mac",
      "Subscription released",
    ])
      expect(hostGone(new Error(message))).toBe(true);
    expect(hostGone(new Error("socket closed"))).toBe(false);
    expect(hostGone("Subscription released")).toBe(true);
  });

  it("turns a throwing update into a failure", async () => {
    const h = harness();
    h.feed.start();
    const sub = await h.connect();
    sub.snapshot(page([withPr("w1", 1)]));
    h.store.setHost = () => {
      throw new Error("boom");
    };
    sub.update({ kind: "upsert", workspace: withPr("w1", 2) });
    await flush();
    expect(sub.released).toBe(true);
  });
});
