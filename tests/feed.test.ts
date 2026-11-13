import { describe, expect, it } from "vitest";
import {
  type FeedCodec,
  type FeedObserver,
  type FeedPage,
  type FeedQuery,
  type FeedStoreWriter,
  type FeedSubscription,
  createFeedController,
} from "../shared/feed";
import { agentCodec, createAgentFeedStore } from "../shared/agent-feed";
import { createPrFeedStore } from "../shared/pr";
import { workspaceCodec } from "../shared/pr-feed";

// The generic controller, once per codec: each codec brings its own list entries, update
// payloads and a way to read back what the store holds.

interface Case {
  name: string;
  codec: FeedCodec<unknown>;
  updateType: string;
  createStore(): FeedStoreWriter<unknown> & {
    error(): string | null;
    loaded(serverId: string): boolean;
  };
  /** A list entry for `id` carrying the number `n`. */
  entry(id: string, n: number): unknown;
  upsert(id: string, n: number): unknown;
  remove(id: string): unknown;
  /** [id, n] for every entry of host "mac", sorted by id. */
  read(store: unknown): [string, number][];
}

const withPr = (id: string, number: number) => ({
  id,
  githubRuntime: {
    pullRequest: {
      number,
      url: `https://github.com/mpran/docksnap/pull/${number}`,
      title: id,
      state: "open",
      isMerged: false,
    },
  },
});

const sorted = (pairs: [string, number][]) =>
  pairs.sort(([left], [right]) => left.localeCompare(right));

const workspaceCase: Case = {
  name: "workspace",
  codec: workspaceCodec as FeedCodec<unknown>,
  updateType: "workspace_update",
  createStore() {
    const store = createPrFeedStore();
    return {
      ...store,
      host: store.host,
      setHost: store.setHost as FeedStoreWriter<unknown>["setHost"],
      error: () => store.status().error,
    };
  },
  entry: withPr,
  upsert: (id, n) => ({ kind: "upsert", workspace: withPr(id, n) }),
  remove: (id) => ({ kind: "remove", id }),
  read: (store) =>
    sorted(
      [...(store as ReturnType<typeof createPrFeedStore>).host("mac").prs].map(([key, pr]) => [
        JSON.parse(key)[1] as string,
        pr.number,
      ]),
    ),
};

/** An agent whose last error carries the number. */
const agentWith = (id: string, n: number) => ({
  id,
  workspaceId: "w1",
  lastError: String(n),
  pendingPermissions: [],
});

const agentCase: Case = {
  name: "agent",
  codec: agentCodec as FeedCodec<unknown>,
  updateType: "agent_update",
  createStore() {
    const store = createAgentFeedStore();
    return {
      ...store,
      setHost: store.setHost as FeedStoreWriter<unknown>["setHost"],
      error: () => store.status().error,
    };
  },
  entry: (id, n) => ({ agent: agentWith(id, n), project: null }),
  upsert: (id, n) => ({ kind: "upsert", agent: agentWith(id, n) }),
  remove: (id) => ({ kind: "remove", agentId: id }),
  read: (store) =>
    sorted(
      [...(store as ReturnType<typeof createAgentFeedStore>).host("mac").agents].map(
        ([key, agent]) => [JSON.parse(key)[1] as string, Number(agent.lastError)],
      ),
    ),
};

const CASES: Case[] = [workspaceCase, agentCase];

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

const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

const page = (entries: unknown[], nextCursor: string | null = null): FeedPage => ({
  entries,
  pageInfo: { hasMore: nextCursor !== null, nextCursor },
});

function harness(c: Case) {
  const store = c.createStore();
  const opens: { query: FeedQuery; result: Deferred<FeedSubscription> }[] = [];
  const lists: { query: FeedQuery; result: Deferred<FeedPage> }[] = [];
  const timers: { run: () => void; ms: number; cleared: boolean }[] = [];
  const feed = createFeedController(
    {
      serverId: "mac",
      store,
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
    },
    c.codec,
  );
  class Sub implements FeedSubscription {
    observer: FeedObserver | null = null;
    released = false;
    subscribe(observer: FeedObserver) {
      this.observer = observer;
      return () => {
        this.observer = null;
      };
    }
    release() {
      this.released = true;
      return Promise.resolve();
    }
  }
  const connect = async () => {
    const sub = new Sub();
    opens.at(-1)?.result.resolve(sub);
    await flush();
    return sub;
  };
  const tick = async () => {
    const timer = timers.filter((t) => !t.cleared).at(-1);
    if (!timer) throw new Error("no timer");
    timer.cleared = true;
    timer.run();
    await flush();
    return timer.ms;
  };
  const update = (sub: Sub, payload: unknown) =>
    sub.observer?.update({ type: c.updateType, payload });
  return { store, opens, lists, timers, feed, connect, tick, update, read: () => c.read(store) };
}

describe.each(CASES)("feed controller ($name codec)", (c) => {
  it("opens a subscribed list with background entries and loads every page", async () => {
    const h = harness(c);
    h.feed.start();
    expect(h.opens[0]?.query).toEqual({ includeBackground: true, page: { limit: 200 } });
    const sub = await h.connect();
    sub.observer?.snapshot(page([c.entry("a", 1)], "c2"));
    expect(h.store.loaded("mac")).toBe(false);
    expect(h.lists[0]?.query).toEqual({ includeBackground: true, page: { limit: 200, cursor: "c2" } });
    h.lists[0]?.result.resolve(page([c.entry("b", 2)]));
    await flush();
    expect(h.read()).toEqual([
      ["a", 1],
      ["b", 2],
    ]);
    expect(h.store.loaded("mac")).toBe(true);
    expect(h.store.error()).toBeNull();
  });

  it("keeps an update over older page data, drops one removed before its page, prunes the unseen", async () => {
    const h = harness(c);
    h.feed.start();
    const sub = await h.connect();
    sub.observer?.snapshot(page([c.entry("a", 1), c.entry("gone", 9)]));
    sub.observer?.snapshot(page([c.entry("a", 1)], "c2"));
    h.update(sub, c.upsert("b", 20));
    h.update(sub, c.remove("x"));
    h.lists[0]?.result.resolve(page([c.entry("b", 2), c.entry("x", 3)]));
    await flush();
    expect(h.read()).toEqual([
      ["a", 1],
      ["b", 20],
    ]);
  });

  it("ignores updates of another type", async () => {
    const h = harness(c);
    h.feed.start();
    const sub = await h.connect();
    sub.observer?.snapshot(page([c.entry("a", 1)]));
    sub.observer?.update({ type: "something_else", payload: c.upsert("a", 5) });
    expect(h.read()).toEqual([["a", 1]]);
  });

  it("drops a superseded snapshot's pages", async () => {
    const h = harness(c);
    h.feed.start();
    const sub = await h.connect();
    sub.observer?.snapshot(page([c.entry("a", 1)], "x2"));
    sub.observer?.snapshot(page([c.entry("a", 1)], "y2"));
    h.lists[0]?.result.resolve(page([c.entry("old", 9)]));
    await flush();
    expect(h.read()).toEqual([["a", 1]]);
  });

  it("backs off 2 s doubling to 60 s and resets after a full load", async () => {
    const h = harness(c);
    h.feed.start();
    const delays: number[] = [];
    for (let attempt = 0; attempt <= 6; attempt += 1) {
      h.opens.at(-1)?.result.reject(new Error("socket closed"));
      await flush();
      expect(h.store.error()).toBe("connection");
      delays.push(await h.tick());
    }
    expect(delays).toEqual([2000, 4000, 8000, 16000, 32000, 60000, 60000]);
    const sub = await h.connect();
    sub.observer?.snapshot(page([]));
    expect(h.store.error()).toBeNull();
    sub.observer?.error(new Error("socket closed"));
    await flush();
    expect(sub.released).toBe(true);
    expect(await h.tick()).toBe(2000);
  });

  it("fails on a repeated cursor and on more pages without a cursor", async () => {
    const h = harness(c);
    h.feed.start();
    let sub = await h.connect();
    sub.observer?.snapshot(page([c.entry("a", 1)], "c2"));
    h.lists[0]?.result.resolve(page([], "c2"));
    await flush();
    expect(h.store.error()).toBe("connection");
    expect(sub.released).toBe(true);
    await h.tick();
    sub = await h.connect();
    sub.observer?.snapshot({ entries: [], pageInfo: { hasMore: true, nextCursor: null } });
    await flush();
    expect(sub.released).toBe(true);
  });

  it("retries without background entries when the daemon refuses them", async () => {
    const h = harness(c);
    h.feed.start();
    h.opens[0]?.result.reject(new Error("Update the host to use background workspaces."));
    await flush();
    expect(h.store.error()).toBeNull();
    expect(await h.tick()).toBe(0);
    expect(h.opens[1]?.query).toEqual({ page: { limit: 200 } });
  });

  it("retries a host that went away without an error, and isn't loaded meanwhile", async () => {
    const h = harness(c);
    h.feed.start();
    const sub = await h.connect();
    sub.observer?.snapshot(page([c.entry("a", 1)]));
    sub.observer?.error(new Error("Paseo host is disconnected: mac"));
    await flush();
    expect(h.store.error()).toBeNull();
    expect(h.store.loaded("mac")).toBe(false);
    expect(await h.tick()).toBe(2000);
  });

  it("releases everything on dispose and forgets the host", async () => {
    const h = harness(c);
    h.feed.start();
    const sub = await h.connect();
    sub.observer?.snapshot(page([c.entry("a", 1)], "c2"));
    h.feed.dispose();
    h.lists[0]?.result.resolve(page([c.entry("b", 2)]));
    await flush();
    expect(sub.released).toBe(true);
    expect(h.read()).toEqual([]);
    expect(h.store.loaded("mac")).toBe(false);
    expect(h.timers.filter((timer) => !timer.cleared)).toHaveLength(0);
  });
});
