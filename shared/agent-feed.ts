import { z } from "zod";
import { sameValue } from "./equal";
import type {
  FeedCodec,
  FeedPage,
  FeedQuery,
  FeedStoreWriter,
  FeedSubscription,
  HostFeedDeps,
} from "./feed";
import {
  type FeedErrorKind,
  type FeedStatus,
  QUEUE_FEED_MESSAGES,
  type WorkspaceFeedError,
  feedError,
  nextFeedStatus,
  workspaceKey,
} from "./pr";

// The agent feed: each online host's raw agent snapshots, for the pending permission requests,
// last error and attention time the sidebar-view agent snapshot lacks. Outside the contract, so
// every read is guarded: a change turns into the feed bar, never a crash. Inbox only.

export type RequestKind = "tool" | "plan" | "question" | "mode" | "other" | "unknown";

const KINDS: readonly string[] = ["tool", "plan", "question", "mode", "other"];

export interface PermissionAction {
  id: string;
  label: string;
  behavior: "allow" | "deny";
  /** Paseo's `primary | secondary | danger`; any string is kept. */
  variant: string | null;
}

export interface PermissionRequest {
  id: string;
  name: string;
  kind: RequestKind;
  title: string | null;
  description: string | null;
  input: Readonly<Record<string, unknown>> | null;
  actions: readonly PermissionAction[] | null;
  metadata: Readonly<Record<string, unknown>> | null;
}

/** One agent as Inbox reads it. */
export interface AgentFeedEntry {
  /** The agent's workspace ref key, or null when the snapshot names none. */
  workspaceKey: string | null;
  /** Pending requests in the agent's order. */
  requests: readonly PermissionRequest[];
  lastError: string | null;
  /** Epoch ms the agent started wanting attention, or null. */
  attentionAt: number | null;
}

const actionSchema = z.object({
  id: z.string(),
  label: z.string(),
  behavior: z.enum(["allow", "deny"]),
  variant: z.string().nullish(),
});

const requestSchema = z.object({
  id: z.string(),
  name: z.string(),
  kind: z.string(),
  title: z.string().nullish(),
  description: z.string().nullish(),
  input: z.record(z.string(), z.unknown()).nullish(),
  actions: z.array(actionSchema).nullish(),
  metadata: z.record(z.string(), z.unknown()).nullish(),
});

const agentSchema = z.object({
  id: z.string(),
  workspaceId: z.string().nullish(),
  lastError: z.string().nullish(),
  attentionTimestamp: z.string().nullish(),
  pendingPermissions: z.array(requestSchema),
});

export type AgentParse =
  | { kind: "ok"; agent: AgentFeedEntry }
  /** Background or archived: not shown, never an error. */
  | { kind: "dropped" }
  | { kind: "malformed"; reason: string };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function agentKey(serverId: string, id: string): string {
  return JSON.stringify([serverId, id]);
}

function time(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? null : parsed;
}

/** The agent's ref key and what Inbox reads from it. An agent without an id is malformed. */
export function parseAgent(serverId: string, raw: unknown): { key: string; parse: AgentParse } {
  const id = isRecord(raw) && typeof raw.id === "string" ? raw.id : null;
  if (id === null)
    return {
      key: JSON.stringify([serverId, null]),
      parse: { kind: "malformed", reason: "agent has no id" },
    };
  const key = agentKey(serverId, id);
  if (isRecord(raw) && (raw.background === true || (typeof raw.archivedAt === "string" && raw.archivedAt)))
    return { key, parse: { kind: "dropped" } };
  const parsed = agentSchema.safeParse(raw);
  if (!parsed.success)
    return { key, parse: { kind: "malformed", reason: parsed.error.issues[0]?.message ?? "invalid" } };
  const agent = parsed.data;
  return {
    key,
    parse: {
      kind: "ok",
      agent: {
        workspaceKey: agent.workspaceId ? workspaceKey(serverId, agent.workspaceId) : null,
        lastError: agent.lastError ?? null,
        attentionAt: time(agent.attentionTimestamp),
        requests: agent.pendingPermissions.map((request) => ({
          id: request.id,
          name: request.name,
          kind: KINDS.includes(request.kind) ? (request.kind as RequestKind) : "unknown",
          title: request.title ?? null,
          description: request.description ?? null,
          input: request.input ?? null,
          actions:
            request.actions?.map((action) => ({
              id: action.id,
              label: action.label,
              behavior: action.behavior,
              variant: action.variant ?? null,
            })) ?? null,
          metadata: request.metadata ?? null,
        })),
      },
    },
  };
}

// ------------------------------------------------------------------ codec

export interface HostAgents {
  agents: ReadonlyMap<string, AgentFeedEntry>;
  /** Keys of agents that didn't parse. */
  malformed: ReadonlySet<string>;
}

export const EMPTY_AGENTS: HostAgents = { agents: new Map(), malformed: new Set() };

function unchanged(host: HostAgents, key: string, parse: AgentParse): boolean {
  const old = host.agents.get(key);
  if (parse.kind === "ok")
    return old !== undefined && !host.malformed.has(key) && sameValue(old, parse.agent);
  if (parse.kind === "malformed") return old === undefined && host.malformed.has(key);
  return old === undefined && !host.malformed.has(key);
}

function put(
  draft: { agents: Map<string, AgentFeedEntry>; malformed: Set<string> },
  key: string,
  parse: AgentParse,
  previous: HostAgents,
): void {
  draft.agents.delete(key);
  draft.malformed.delete(key);
  if (parse.kind === "malformed") draft.malformed.add(key);
  else if (parse.kind === "ok") {
    const old = previous.agents.get(key);
    draft.agents.set(key, old && sameValue(old, parse.agent) ? old : parse.agent);
  }
}

function upsert(
  host: HostAgents,
  serverId: string,
  agents: readonly unknown[],
  skip: ReadonlySet<string>,
): { host: HostAgents; keys: string[] } {
  let draft: { agents: Map<string, AgentFeedEntry>; malformed: Set<string> } | null = null;
  const keys: string[] = [];
  for (const raw of agents) {
    const { key, parse } = parseAgent(serverId, raw);
    keys.push(key);
    if (skip.has(key) || unchanged(draft ?? host, key, parse)) continue;
    draft ??= { agents: new Map(host.agents), malformed: new Set(host.malformed) };
    put(draft, key, parse, host);
  }
  return { host: draft ?? host, keys };
}

function remove(host: HostAgents, key: string): HostAgents {
  if (!host.agents.has(key) && !host.malformed.has(key)) return host;
  const agents = new Map(host.agents);
  const malformed = new Set(host.malformed);
  agents.delete(key);
  malformed.delete(key);
  return { agents, malformed };
}

/** Directory entries are `{ agent, project }`; anything else is read as the agent itself. */
function unwrap(entry: unknown): unknown {
  return isRecord(entry) && "agent" in entry ? entry.agent : entry;
}

export const agentCodec: FeedCodec<HostAgents> = {
  noun: "Agent",
  updateType: "agent_update",
  upsertPage: (host, serverId, entries, skip) => upsert(host, serverId, entries.map(unwrap), skip),
  applyUpdate(host, serverId, payload) {
    if (!isRecord(payload)) return host;
    if (payload.kind === "upsert") return upsert(host, serverId, [payload.agent], new Set()).host;
    if (payload.kind === "remove" && typeof payload.agentId === "string")
      return remove(host, agentKey(serverId, payload.agentId));
    return host;
  },
  updateKey(serverId, payload) {
    if (!isRecord(payload)) return null;
    if (payload.kind === "remove")
      return typeof payload.agentId === "string" ? agentKey(serverId, payload.agentId) : null;
    if (payload.kind === "upsert" && isRecord(payload.agent) && typeof payload.agent.id === "string")
      return agentKey(serverId, payload.agent.id);
    return null;
  },
  prune(host, keep) {
    const gone = (key: string) => !keep.has(key);
    if (![...host.agents.keys(), ...host.malformed].some(gone)) return host;
    return {
      agents: new Map([...host.agents].filter(([key]) => keep.has(key))),
      malformed: new Set([...host.malformed].filter((key) => keep.has(key))),
    };
  },
};

// ------------------------------------------------------------------ list calls

/** What the agent feed lists: active agents only, as Paseo's own agent directory does. */
export type AgentListOptions = FeedQuery & { scope: "active"; subscribe?: Record<string, never> };

export interface AgentLister {
  list(options: AgentListOptions): Promise<FeedPage & { subscription?: FeedSubscription | null }>;
}

/**
 * The feed controller's list calls for one host. `agents` runs on every call, so a retry after
 * a connection change uses the new client.
 */
export function agentFeedCalls(
  agents: () => AgentLister,
): Pick<HostFeedDeps<HostAgents>, "subscribe" | "list"> {
  return {
    async subscribe(query) {
      const { subscription } = await agents().list({ ...query, scope: "active", subscribe: {} });
      if (!subscription) throw new Error("Agent list returned no subscription");
      return subscription;
    },
    list: (query) => agents().list({ ...query, scope: "active" }),
  };
}

// ------------------------------------------------------------------ store

/**
 * Every online host's agents and the feed's error, outside React. While the feed is in error
 * `agents()` is empty, so Inbox degrades as a whole.
 */
export interface AgentFeedStore extends FeedStoreWriter<HostAgents> {
  subscribe(listener: () => void): () => void;
  /** Agent ref key → entry; empty while the feed is in error. Same map until one changes. */
  agents(): ReadonlyMap<string, AgentFeedEntry>;
  /** The request is still pending on the agent, as the feed reads it now. */
  hasRequest(agentKey: string, requestId: string): boolean;
  status(): FeedStatus;
  /** The error the bar shows, or null when healthy or dismissed. */
  bar(): FeedErrorKind | null;
  /** Hides the bar until the error changes, or a recovery is followed by a new failure. */
  dismiss(): void;
  /** A full load since the host's last subscribe; false while it fails or is offline. */
  loaded(serverId: string): boolean;
  /** The host has had a full load since it came online. */
  ready(serverId: string): boolean;
  /** The feed threw while rendering. */
  crash(): void;
  /** The feed's boundary mounted fresh: a past crash no longer counts. */
  recover(): void;
}

const NO_AGENTS: ReadonlyMap<string, AgentFeedEntry> = new Map();

export function createAgentFeedStore(): AgentFeedStore {
  const hosts = new Map<string, HostAgents>();
  const failing = new Set<string>();
  const loadedHosts = new Set<string>();
  const readyHosts = new Set<string>();
  const listeners = new Set<() => void>();
  let crashed = false;
  let merged: ReadonlyMap<string, AgentFeedEntry> = NO_AGENTS;
  let status: FeedStatus = { error: null, episode: 0, last: null };
  let dismissed: number | null = null;

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const changed = (hostsChanged: boolean, recovery = true) => {
    if (hostsChanged) {
      const next = new Map<string, AgentFeedEntry>();
      for (const host of hosts.values()) for (const [key, agent] of host.agents) next.set(key, agent);
      merged = next;
    }
    const error = feedError({
      malformed: [...hosts.values()].some((host) => host.malformed.size > 0),
      failing: crashed || failing.size > 0,
    });
    const next = nextFeedStatus(status, error, recovery);
    if (!hostsChanged && next === status) return;
    status = next;
    notify();
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    agents: () => (status.error ? NO_AGENTS : merged),
    hasRequest: (key, requestId) =>
      merged.get(key)?.requests.some((request) => request.id === requestId) ?? false,
    status: () => status,
    bar: () => (status.error !== null && dismissed !== status.episode ? status.error : null),
    dismiss() {
      if (status.error === null) return;
      dismissed = status.episode;
      notify();
    },
    loaded: (serverId) => loadedHosts.has(serverId) && !failing.has(serverId),
    ready: (serverId) => readyHosts.has(serverId),
    setLoaded(serverId, value) {
      let change = false;
      if (value && !readyHosts.has(serverId)) {
        readyHosts.add(serverId);
        change = true;
      }
      if (loadedHosts.has(serverId) !== value) {
        if (value) loadedHosts.add(serverId);
        else loadedHosts.delete(serverId);
        change = true;
      }
      if (change) notify();
    },
    host: (serverId) => hosts.get(serverId) ?? EMPTY_AGENTS,
    setHost(serverId, host) {
      if (hosts.get(serverId) === host) return;
      hosts.set(serverId, host);
      changed(true);
    },
    setFailing(serverId, value) {
      if (failing.has(serverId) === value) return;
      if (value) failing.add(serverId);
      else failing.delete(serverId);
      changed(false);
    },
    dropHost(serverId) {
      const had = hosts.delete(serverId);
      failing.delete(serverId);
      loadedHosts.delete(serverId);
      readyHosts.delete(serverId);
      changed(had, false);
    },
    crash() {
      crashed = true;
      changed(false);
    },
    recover() {
      if (!crashed) return;
      crashed = false;
      changed(false);
    },
  };
}

// ------------------------------------------------------------------ bar

export const AGENT_FEED_MESSAGES: Record<FeedErrorKind, string> = {
  schema: "Agent requests unavailable: Paseo’s agent data changed. Open each workspace to answer.",
  connection:
    "Agent requests unavailable: lost the connection to Paseo’s agent data. Open each workspace to answer.",
};

/** Inbox's bar: the agent feed's error first, then the workspace feed's in Inbox's order. */
export function inboxBar(
  agent: FeedErrorKind | null,
  workspace: WorkspaceFeedError | null,
): { feed: "agent" | "workspace"; text: string } | null {
  if (agent !== null) return { feed: "agent", text: AGENT_FEED_MESSAGES[agent] };
  if (workspace !== null) return { feed: "workspace", text: QUEUE_FEED_MESSAGES[workspace] };
  return null;
}
