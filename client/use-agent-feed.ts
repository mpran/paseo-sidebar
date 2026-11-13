import { getPaseoClient, useHosts } from "@getpaseo/plugin/client";
import { Component, type ReactNode, createElement, useEffect, useSyncExternalStore } from "react";
import { type AgentFeedEntry, type AgentFeedStore, agentCodec } from "../shared/agent-feed";
import { createFeedController } from "../shared/feed";
import type { FeedErrorKind } from "../shared/pr";

// Pending permission requests, last errors and attention times come from each online host's raw
// agent snapshots, outside the sidebar-view contract. Inbox mounts this feed only while it shows;
// every callback is guarded, and a failure only turns into the feed bar and a degraded Inbox.

const NO_AGENTS: ReadonlyMap<string, AgentFeedEntry> = new Map();

function useOnline(): string[] {
  return useHosts()
    .filter((host) => host.status === "online")
    .map((host) => host.serverId);
}

export interface AgentFeedData {
  /** Agent ref key → entry; empty while off or in error. */
  agents: ReadonlyMap<string, AgentFeedEntry>;
  /** The feed's error, schema or connection, whether or not its bar was dismissed. */
  error: FeedErrorKind | null;
  /** Every online host's feed has had its first full load. */
  ready: boolean;
}

/** The agent feed for Inbox. Off while `enabled` is false: empty, healthy and not ready. */
export function useAgentFeedData(store: AgentFeedStore, enabled: boolean): AgentFeedData {
  const online = useOnline();
  const agents = useSyncExternalStore(store.subscribe, () => (enabled ? store.agents() : NO_AGENTS));
  const error = useSyncExternalStore(store.subscribe, () => (enabled ? store.status().error : null));
  const ready = useSyncExternalStore(
    store.subscribe,
    () => enabled && online.every((serverId) => store.ready(serverId)),
  );
  return { agents, error, ready };
}

/** The error the agent feed's bar shows, or null when healthy or dismissed. */
export function useAgentFeedBar(store: AgentFeedStore, enabled: boolean): FeedErrorKind | null {
  return useSyncExternalStore(store.subscribe, () => (enabled ? store.bar() : null));
}

/** One online host's agent feed; the state machine lives in shared/feed. */
function HostAgentFeed({ serverId, store }: { serverId: string; store: AgentFeedStore }): null {
  useEffect(() => {
    // getPaseoClient on every call, so a retry after a connection change uses the new one.
    const feed = createFeedController(
      {
        serverId,
        store,
        subscribe: async (query) =>
          (
            await getPaseoClient(serverId).agents.list({
              scope: "active",
              ...query,
              subscribe: {},
            })
          ).subscription,
        list: (query) => getPaseoClient(serverId).agents.list({ scope: "active", ...query }),
        setTimeout: (run, ms) => setTimeout(run, ms),
        clearTimeout: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      },
      agentCodec,
    );
    feed.start();
    return () => feed.dispose();
  }, [serverId, store]);
  return null;
}

/** One agent subscription per online host, released when the host goes or Inbox closes. */
export function AgentFeed({ store }: { store: AgentFeedStore }): ReactNode {
  return useOnline().map((serverId) =>
    createElement(HostAgentFeed, { key: serverId, serverId, store }),
  );
}

/** A throw in the agent feed becomes its connection error; Inbox degrades, the view works. */
export class AgentFeedBoundary extends Component<
  { store: AgentFeedStore; children: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  /** Inbox mounts the feed afresh each time it opens; a crash in an earlier one is over. */
  override componentDidMount(): void {
    if (!this.state.failed) this.props.store.recover();
  }

  override componentDidCatch(): void {
    this.props.store.crash();
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}
