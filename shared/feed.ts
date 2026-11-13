import { retryDelay } from "./pr";

// One online host's raw feed: a subscribed list, every further page, then the subscription's
// updates. A failure releases everything and retries with backoff; a full load clears the error.
// The Paseo client, the subscription and the timers come in from the caller; what a list entry
// or an update means comes from the feed's codec.

const PAGE = 200;

export interface FeedPage {
  entries: readonly unknown[];
  pageInfo: { hasMore: boolean; nextCursor?: string | null };
}

export interface FeedQuery {
  includeBackground?: true;
  page: { limit: number; cursor?: string };
}

export interface FeedObserver {
  snapshot(page: FeedPage): void;
  update(message: { type: string; payload?: unknown }): void;
  error(error: unknown): void;
}

export interface FeedSubscription {
  subscribe(observer: FeedObserver): () => void;
  release(): Promise<void>;
}

/** What the controller writes: one host's state, its failure and whether it has fully loaded. */
export interface FeedStoreWriter<H> {
  host(serverId: string): H;
  setHost(serverId: string, host: H): void;
  setFailing(serverId: string, failing: boolean): void;
  setLoaded(serverId: string, loaded: boolean): void;
  /** Forgets a host that went offline: it contributes nothing and is not an error. */
  dropHost(serverId: string): void;
}

/** How one feed reads its list entries and updates into a host's state `H`. */
export interface FeedCodec<H> {
  /** "Workspace", "Agent": names the list in page errors. */
  noun: string;
  /** The update message type the subscription delivers, e.g. `workspace_update`. */
  updateType: string;
  /**
   * A page of a full list applied over `host`, leaving the keys in `skip` alone. Returns the keys
   * the page lists, and `host` itself when nothing changed.
   */
  upsertPage(
    host: H,
    serverId: string,
    entries: readonly unknown[],
    skip: ReadonlySet<string>,
  ): { host: H; keys: string[] };
  /** Applies one update payload; kinds it doesn't know leave the host unchanged. */
  applyUpdate(host: H, serverId: string, payload: unknown): H;
  /** The key an update payload is about, or null. */
  updateKey(serverId: string, payload: unknown): string | null;
  /** Drops every key not in `keep`; returns `host` itself when none is dropped. */
  prune(host: H, keep: ReadonlySet<string>): H;
}

export interface HostFeedDeps<H> {
  serverId: string;
  store: FeedStoreWriter<H>;
  /** Lists the first page with a subscription to the list. */
  subscribe(query: FeedQuery): Promise<FeedSubscription>;
  /** Lists one further page. */
  list(query: FeedQuery): Promise<FeedPage>;
  setTimeout(run: () => void, ms: number): unknown;
  clearTimeout(timer: unknown): void;
}

export interface HostFeedController {
  start(): void;
  /** Releases the subscription, cancels any retry and forgets the host. */
  dispose(): void;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * The host went away or its connection was replaced; its status update unmounts the feed or
 * the retry picks up the new connection. Not a feed failure.
 */
export function hostGone(error: unknown): boolean {
  return /Paseo host is disconnected|Unknown Paseo host|Paseo client is released|Paseo connection changed; call getPaseoClient again|Subscription released/.test(
    errorText(error),
  );
}

/** An older daemon refuses `includeBackground`; list without it. */
function backgroundRefused(error: unknown): boolean {
  return /background workspaces/i.test(errorText(error));
}

export function createFeedController<H>(
  deps: HostFeedDeps<H>,
  codec: FeedCodec<H>,
): HostFeedController {
  const { serverId, store } = deps;
  let disposed = false;
  let attempt = 0;
  let background = true;
  let timer: unknown = null;
  let subscription: FeedSubscription | null = null;
  let unobserve: (() => void) | null = null;
  /** Bumped by each snapshot and each stop, so pages of an older load are dropped. */
  let generation = 0;
  /** Keys an update changed since the snapshot; older page data mustn't overwrite them. */
  let touched = new Set<string>();
  /** Keys the current load has listed or updated; the rest are pruned after the last page. */
  let seen = new Set<string>();

  const stop = () => {
    unobserve?.();
    unobserve = null;
    const current = subscription;
    subscription = null;
    generation += 1;
    try {
      void current?.release().catch(() => {});
    } catch {
      // Already released.
    }
  };
  const schedule = (ms: number) => {
    if (disposed) return;
    if (timer !== null) deps.clearTimeout(timer);
    timer = deps.setTimeout(() => {
      timer = null;
      void start();
    }, ms);
  };
  const fail = (error: unknown) => {
    if (disposed) return;
    stop();
    // What the host shows may be stale until the reload's last page; confirms wait for it.
    store.setLoaded(serverId, false);
    if (background && backgroundRefused(error)) {
      background = false;
      schedule(0);
      return;
    }
    if (!hostGone(error)) store.setFailing(serverId, true);
    schedule(retryDelay(attempt));
    attempt += 1;
  };
  const guard = (run: () => void) => {
    if (disposed) return;
    try {
      run();
    } catch (error) {
      fail(error);
    }
  };
  const query = (cursor?: string): FeedQuery => ({
    ...(background ? { includeBackground: true as const } : {}),
    page: cursor === undefined ? { limit: PAGE } : { limit: PAGE, cursor },
  });

  /** Merges a page into the live host and returns the next cursor, or null after the last page. */
  const take = (page: FeedPage, cursors: Set<string>): string | null => {
    const { host, keys } = codec.upsertPage(store.host(serverId), serverId, page.entries, touched);
    for (const key of keys) seen.add(key);
    store.setHost(serverId, host);
    if (!page.pageInfo.hasMore) return null;
    const cursor = page.pageInfo.nextCursor;
    if (!cursor) throw new Error(`${codec.noun} list has more pages but no cursor`);
    if (cursors.has(cursor)) throw new Error(`${codec.noun} list repeated page cursor ${cursor}`);
    cursors.add(cursor);
    return cursor;
  };
  const loaded = () => {
    store.setHost(serverId, codec.prune(store.host(serverId), seen));
    attempt = 0;
    store.setFailing(serverId, false);
    store.setLoaded(serverId, true);
  };

  async function loadPages(first: string, current: number): Promise<void> {
    const cursors = new Set([first]);
    let next: string | null = first;
    while (next !== null) {
      const page = await deps.list(query(next));
      if (disposed || current !== generation) return;
      next = take(page, cursors);
    }
    loaded();
  }

  const snapshot = (page: FeedPage) =>
    guard(() => {
      generation += 1;
      const current = generation;
      touched = new Set();
      seen = new Set();
      const cursor = take(page, new Set());
      if (cursor === null) {
        loaded();
        return;
      }
      loadPages(cursor, current).catch((error: unknown) => {
        if (current === generation) fail(error);
      });
    });

  const update = (message: { type: string; payload?: unknown }) =>
    guard(() => {
      if (message.type !== codec.updateType) return;
      const key = codec.updateKey(serverId, message.payload);
      if (key !== null) {
        touched.add(key);
        seen.add(key);
      }
      store.setHost(serverId, codec.applyUpdate(store.host(serverId), serverId, message.payload));
    });

  async function start(): Promise<void> {
    if (disposed) return;
    store.setLoaded(serverId, false);
    try {
      const opened = await deps.subscribe(query());
      if (disposed) {
        void opened.release().catch(() => {});
        return;
      }
      subscription = opened;
      // Observing the subscription itself replays updates since its snapshot and delivers a
      // fresh snapshot after a reconnect, which the plain update listeners don't.
      unobserve = opened.subscribe({ snapshot, update, error: (error) => guard(() => fail(error)) });
    } catch (error) {
      fail(error);
    }
  }

  return {
    start() {
      void start();
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      if (timer !== null) deps.clearTimeout(timer);
      timer = null;
      stop();
      store.dropHost(serverId);
    },
  };
}
