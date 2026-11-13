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
import type { GitInfo } from "../shared/git";
import {
  type FeedErrorKind,
  type FeedHealth,
  type PrFeedStore,
  type PrInfo,
  type WorkspaceFeedError,
  loadedSignature,
} from "../shared/pr";
import { createHostFeedController } from "../shared/pr-feed";

// PR and CI status come from the raw workspace descriptors of each online host, outside the
// sidebar-view contract. Nothing here may break the view: every callback is guarded, and a
// failure only turns into the feed bar.

const NO_TEXT: ReadonlyMap<string, string> = new Map();

export const PrFeedContext = createContext<PrFeedStore | null>(null);

const noSubscribe = () => () => {};

export function usePrFrom(store: PrFeedStore | null, workspaceKey: string | null): PrInfo | null {
  return useSyncExternalStore(store?.subscribePr ?? noSubscribe, () =>
    store && workspaceKey !== null ? store.pr(workspaceKey) : null,
  );
}

/**
 * One row's PR. Rows re-render only when their own entry or the feed's error changes, and
 * git-only changes don't call back at all.
 */
export function usePr(workspaceKey: string | null): PrInfo | null {
  return usePrFrom(useContext(PrFeedContext), workspaceKey);
}

/** The error the PR feed bar shows, or null. */
export function useFeedBar(store: PrFeedStore): FeedErrorKind | null {
  return useSyncExternalStore(store.subscribePr, store.bar);
}

/** The error a queue mode's bar shows, first in `order`, or null. */
export function useFeedBarFor(
  store: PrFeedStore,
  order: readonly WorkspaceFeedError[],
): WorkspaceFeedError | null {
  return useSyncExternalStore(store.subscribe, () => store.barFor(order));
}

const NO_PRS: ReadonlyMap<string, PrInfo> = new Map();
const NO_GIT: ReadonlyMap<string, GitInfo> = new Map();
const ALL_HEALTHY: FeedHealth = { pr: true, git: true };

/**
 * Every PR and git state with each family's health, for a queue that sorts by them. Off while
 * `enabled` is false, so feed updates don't re-render other modes.
 */
export function useFeedData(
  store: PrFeedStore,
  enabled: boolean,
): { prs: ReadonlyMap<string, PrInfo>; gits: ReadonlyMap<string, GitInfo>; health: FeedHealth } {
  const prs = useSyncExternalStore(store.subscribe, () => (enabled ? store.prs() : NO_PRS));
  const gits = useSyncExternalStore(store.subscribe, () => (enabled ? store.gits() : NO_GIT));
  const health = useSyncExternalStore(store.subscribe, () =>
    enabled ? store.health() : ALL_HEALTHY,
  );
  return { prs, gits, health };
}

/**
 * Every online host's feed has had a full load, so an empty queue means empty and not "not
 * loaded yet". Always true while `enabled` is false.
 */
export function useFeedLoaded(store: PrFeedStore, enabled: boolean): boolean {
  const online = useHosts()
    .filter((host) => host.status === "online")
    .map((host) => host.serverId);
  return useSyncExternalStore(
    store.subscribe,
    () => !enabled || online.every((serverId) => store.loaded(serverId)),
  );
}

/**
 * The workspace feed's connection is up, whether or not its bar was dismissed; true while
 * `enabled` is false. A failing host also reads as not loaded.
 */
export function useFeedConnected(store: PrFeedStore, enabled: boolean): boolean {
  return useSyncExternalStore(store.subscribe, () => !enabled || store.status().error !== "connection");
}

/** Which hosts' feeds have loaded, for memos that read `store.loaded`; "" while `enabled` is false. */
export function useLoadedSignature(store: PrFeedStore, enabled: boolean): string {
  const hostIds = useHosts().map((host) => host.serverId);
  return useSyncExternalStore(store.subscribe, () => (enabled ? loadedSignature(store, hostIds) : ""));
}

/** PR numbers for search, off while the query is empty so PR updates don't re-render the view. */
export function usePrSearchText(
  store: PrFeedStore,
  enabled: boolean,
): ReadonlyMap<string, string> {
  return useSyncExternalStore(store.subscribePr, () => (enabled ? store.searchText() : NO_TEXT));
}

// ------------------------------------------------------------------ subscriptions

/** One online host's feed; the state machine lives in shared/feed, the codec in shared/pr-feed. */
function HostFeed({ serverId, store }: { serverId: string; store: PrFeedStore }): null {
  useEffect(() => {
    // getPaseoClient on every call, so a retry after a connection change uses the new one.
    const feed = createHostFeedController({
      serverId,
      store,
      subscribe: async (query) =>
        (await getPaseoClient(serverId).workspaces.list({ ...query, subscribe: {} })).subscription,
      list: (query) => getPaseoClient(serverId).workspaces.list(query),
      setTimeout: (run, ms) => setTimeout(run, ms),
      clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
    });
    feed.start();
    return () => feed.dispose();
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
