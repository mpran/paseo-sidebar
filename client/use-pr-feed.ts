import { getPaseoClient, useHosts } from "@getpaseo/plugin/client";
import {
  Component,
  type ReactNode,
  createContext,
  createElement,
  useContext,
  useEffect,
  useSyncExternalStore,
} from "react";
import {
  type FeedErrorKind,
  type PrFeedStore,
  type PrInfo,
  applyUpdate,
  retryDelay,
  snapshotHost,
  updateWorkspaceId,
  upsertHost,
} from "../shared/pr";

// PR and CI status come from the raw workspace descriptors of each online host, outside the
// sidebar-view contract. Nothing here may break the view: every callback is guarded, and a
// failure only turns into the feed bar.

const NO_TEXT: ReadonlyMap<string, string> = new Map();

export const PrFeedContext = createContext<PrFeedStore | null>(null);

const noSubscribe = () => () => {};

export function usePrFrom(store: PrFeedStore | null, workspaceKey: string | null): PrInfo | null {
  return useSyncExternalStore(store?.subscribe ?? noSubscribe, () =>
    store && workspaceKey !== null ? store.pr(workspaceKey) : null,
  );
}

/** One row's PR. Rows re-render only when their own entry or the feed's error changes. */
export function usePr(workspaceKey: string | null): PrInfo | null {
  return usePrFrom(useContext(PrFeedContext), workspaceKey);
}

/** The error the PR feed bar shows, or null. */
export function useFeedBar(store: PrFeedStore): FeedErrorKind | null {
  return useSyncExternalStore(store.subscribe, store.bar);
}

/** PR numbers for search, off while the query is empty so PR updates don't re-render the view. */
export function usePrSearchText(
  store: PrFeedStore,
  enabled: boolean,
): ReadonlyMap<string, string> {
  return useSyncExternalStore(store.subscribe, () => (enabled ? store.searchText() : NO_TEXT));
}

// ------------------------------------------------------------------ subscriptions

const PAGE = 200;

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The host went away under us; its status update unmounts the feed. Not a feed failure. */
function hostGone(error: unknown): boolean {
  return /Paseo host is disconnected|Unknown Paseo host/.test(errorText(error));
}

/** An older daemon refuses `includeBackground`; list without it. */
function backgroundRefused(error: unknown): boolean {
  return /background workspaces/i.test(errorText(error));
}

/**
 * One online host: a subscribed workspace list, every further page, then the subscription's
 * updates. A failure releases everything and retries with backoff; recovery clears the error.
 */
function HostFeed({ serverId, store }: { serverId: string; store: PrFeedStore }): null {
  useEffect(() => {
    let disposed = false;
    let attempt = 0;
    let background = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let subscription: { release(): Promise<void> } | null = null;
    let unobserve: (() => void) | null = null;
    /** Bumped by each snapshot, so pages of an older one are dropped. */
    let generation = 0;
    /** Workspaces an update changed since the snapshot; older page data mustn't overwrite them. */
    let touched = new Set<string>();

    const stop = () => {
      unobserve?.();
      unobserve = null;
      const current = subscription;
      subscription = null;
      generation += 1;
      void current?.release().catch(() => {});
    };
    const schedule = (ms: number) => {
      if (disposed) return;
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        void start();
      }, ms);
    };
    const fail = (error: unknown) => {
      if (disposed) return;
      stop();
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
      try {
        run();
      } catch (error) {
        fail(error);
      }
    };
    const query = () => (background ? { includeBackground: true } : {});

    async function loadPages(
      api: ReturnType<typeof getPaseoClient>,
      cursor: string | null,
      current: number,
    ): Promise<void> {
      let next = cursor;
      while (next) {
        const page = await api.workspaces.list({ ...query(), page: { limit: PAGE, cursor: next } });
        if (disposed || current !== generation) return;
        let host = store.host(serverId);
        for (const descriptor of page.entries)
          if (!touched.has(descriptor.id)) host = upsertHost(host, serverId, descriptor);
        store.setHost(serverId, host);
        next = page.pageInfo.hasMore ? page.pageInfo.nextCursor : null;
      }
    }

    async function start(): Promise<void> {
      if (disposed) return;
      try {
        const api = getPaseoClient(serverId);
        const result = await api.workspaces.list({
          ...query(),
          page: { limit: PAGE },
          subscribe: {},
        });
        if (disposed) {
          void result.subscription.release().catch(() => {});
          return;
        }
        subscription = result.subscription;
        // Observing the subscription itself replays updates since its snapshot and delivers a
        // fresh snapshot after a reconnect, which the workspaces.subscribe listener doesn't.
        unobserve = result.subscription.subscribe({
          snapshot: (snapshot) =>
            guard(() => {
              generation += 1;
              const current = generation;
              touched = new Set();
              store.setHost(serverId, snapshotHost(serverId, snapshot.entries, store.host(serverId)));
              const cursor = snapshot.pageInfo.hasMore ? snapshot.pageInfo.nextCursor : null;
              loadPages(api, cursor, current).then(
                () => {
                  if (disposed || current !== generation) return;
                  attempt = 0;
                  store.setFailing(serverId, false);
                },
                (error) => {
                  if (current === generation) fail(error);
                },
              );
            }),
          update: (message) =>
            guard(() => {
              if (message.type !== "workspace_update") return;
              const id = updateWorkspaceId(message.payload);
              if (id !== null) touched.add(id);
              store.setHost(serverId, applyUpdate(store.host(serverId), serverId, message.payload));
            }),
          error: fail,
        });
      } catch (error) {
        fail(error);
      }
    }

    void start();
    return () => {
      disposed = true;
      if (timer) clearTimeout(timer);
      stop();
      store.dropHost(serverId);
    };
  }, [serverId, store]);
  return null;
}

/**
 * One subscription per online host. A host that goes offline or changes connection unmounts its
 * feed, which releases the subscription; coming back online acquires a fresh client.
 */
export function PrFeed({ store }: { store: PrFeedStore }): ReactNode {
  const online = useHosts()
    .filter((host) => host.status === "online")
    .map((host) => host.serverId);
  return online.map((serverId) => createElement(HostFeed, { key: serverId, serverId, store }));
}

/** A throw in the feed becomes the connection-lost bar; the rest of the view keeps working. */
export class PrFeedBoundary extends Component<
  { store: PrFeedStore; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.store.crash();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
