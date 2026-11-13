import { describe, expect, it } from "vitest";
import {
  AGENT_FEED_MESSAGES,
  EMPTY_AGENTS,
  agentCodec,
  agentFeedCalls,
  createAgentFeedStore,
  inboxBar,
  parseAgent,
} from "../shared/agent-feed";

const K = (id: string) => JSON.stringify(["mac", id]);

const request = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  provider: "claude",
  name: "Bash",
  kind: "tool",
  title: "Run tests",
  description: "npm test",
  input: { command: "npm test" },
  detail: { type: "unknown", input: null, output: null },
  ...fields,
});

const agent = (id: string, fields: Record<string, unknown> = {}) => ({
  id,
  provider: "claude",
  cwd: "/tmp",
  workspaceId: `ws-${id}`,
  status: "idle",
  title: null,
  createdAt: "2026-11-13T10:00:00.000Z",
  pendingPermissions: [],
  ...fields,
});

const entry = (value: unknown) => ({ agent: value, project: { projectKey: "p" } });

describe("parseAgent", () => {
  it("reads requests, the last error and the attention time, keyed by agent ref", () => {
    const parsed = parseAgent(
      "mac",
      agent("a1", {
        lastError: "boom",
        attentionTimestamp: "2026-11-13T10:05:00.000Z",
        pendingPermissions: [
          request("r1", {
            actions: [{ id: "yes", label: "Yes", behavior: "allow", variant: "primary", intent: "x" }],
            metadata: { planText: "plan" },
          }),
        ],
      }),
    );
    expect(parsed.key).toBe(K("a1"));
    expect(parsed.parse).toEqual({
      kind: "ok",
      agent: {
        workspaceKey: K("ws-a1"),
        lastError: "boom",
        attentionAt: Date.parse("2026-11-13T10:05:00.000Z"),
        requests: [
          {
            id: "r1",
            name: "Bash",
            kind: "tool",
            title: "Run tests",
            description: "npm test",
            input: { command: "npm test" },
            actions: [{ id: "yes", label: "Yes", behavior: "allow", variant: "primary" }],
            metadata: { planText: "plan" },
          },
        ],
      },
    });
  });

  it("reads an agent without requests, workspace, error or attention", () => {
    const { parse } = parseAgent("mac", agent("a1", { workspaceId: undefined }));
    expect(parse).toEqual({
      kind: "ok",
      agent: { workspaceKey: null, requests: [], lastError: null, attentionAt: null },
    });
  });

  it("turns an unknown kind into `unknown`", () => {
    const { parse } = parseAgent("mac", agent("a1", { pendingPermissions: [request("r1", { kind: "survey" })] }));
    expect(parse.kind === "ok" && parse.agent.requests[0]?.kind).toBe("unknown");
  });

  it("allows null optional fields and an unparseable attention time", () => {
    const { parse } = parseAgent(
      "mac",
      agent("a1", {
        attentionTimestamp: "soon",
        pendingPermissions: [request("r1", { title: null, description: null, actions: null })],
      }),
    );
    expect(parse).toMatchObject({
      kind: "ok",
      agent: { attentionAt: null, requests: [{ title: null, description: null, actions: null }] },
    });
  });

  it("calls malformed actions, a missing request list and a missing id malformed", () => {
    expect(
      parseAgent("mac", agent("a1", { pendingPermissions: [request("r1", { actions: [{ id: "x" }] })] }))
        .parse.kind,
    ).toBe("malformed");
    expect(
      parseAgent("mac", agent("a1", { pendingPermissions: [request("r1", { actions: "yes" })] })).parse
        .kind,
    ).toBe("malformed");
    expect(parseAgent("mac", agent("a1", { pendingPermissions: undefined })).parse.kind).toBe(
      "malformed",
    );
    const noId = parseAgent("mac", { pendingPermissions: [] });
    expect(noId).toMatchObject({ key: JSON.stringify(["mac", null]), parse: { kind: "malformed" } });
  });

  it("drops background and archived agents, even malformed ones", () => {
    expect(parseAgent("mac", agent("a1", { background: true })).parse.kind).toBe("dropped");
    expect(parseAgent("mac", agent("a1", { archivedAt: "2026-11-13T10:00:00.000Z" })).parse.kind).toBe(
      "dropped",
    );
    expect(
      parseAgent("mac", agent("a1", { background: true, pendingPermissions: "junk" })).parse.kind,
    ).toBe("dropped");
    expect(parseAgent("mac", agent("a1", { archivedAt: null, background: false })).parse.kind).toBe(
      "ok",
    );
  });
});

describe("agent codec", () => {
  const page = (...agents: unknown[]) =>
    agentCodec.upsertPage(EMPTY_AGENTS, "mac", agents.map(entry), new Set());

  it("unwraps directory entries and lists every key it saw", () => {
    const { host, keys } = page(agent("a1"), agent("bg", { background: true }), agent("a2"));
    expect(keys).toEqual([K("a1"), K("bg"), K("a2")]);
    expect([...host.agents.keys()]).toEqual([K("a1"), K("a2")]);
  });

  it("keeps the host and each entry when nothing changed", () => {
    const { host } = page(agent("a1", { pendingPermissions: [request("r1")] }));
    const again = agentCodec.upsertPage(host, "mac", [entry(agent("a1", { pendingPermissions: [request("r1")] }))], new Set());
    expect(again.host).toBe(host);
    const changed = agentCodec.upsertPage(
      host,
      "mac",
      [entry(agent("a1", { pendingPermissions: [request("r1")] })), entry(agent("a2"))],
      new Set(),
    );
    expect(changed.host.agents.get(K("a1"))).toBe(host.agents.get(K("a1")));
  });

  it("tracks malformed agents and clears them when they parse again", () => {
    const { host } = page(agent("a1", { pendingPermissions: 3 }));
    expect([...host.malformed]).toEqual([K("a1")]);
    expect(host.agents.size).toBe(0);
    const fixed = agentCodec.applyUpdate(host, "mac", { kind: "upsert", agent: agent("a1") });
    expect(fixed.malformed.size).toBe(0);
    expect(fixed.agents.has(K("a1"))).toBe(true);
  });

  it("removes an agent on a remove update and on an upsert that archives it", () => {
    const { host } = page(agent("a1"), agent("a2"));
    const removed = agentCodec.applyUpdate(host, "mac", { kind: "remove", agentId: "a1" });
    expect([...removed.agents.keys()]).toEqual([K("a2")]);
    const archived = agentCodec.applyUpdate(removed, "mac", {
      kind: "upsert",
      agent: agent("a2", { archivedAt: "2026-11-13T10:00:00.000Z" }),
    });
    expect(archived.agents.size).toBe(0);
    expect(agentCodec.applyUpdate(archived, "mac", { kind: "remove", agentId: "zz" })).toBe(archived);
    expect(agentCodec.applyUpdate(archived, "mac", { kind: "other" })).toBe(archived);
  });

  it("names the key an update is about", () => {
    expect(agentCodec.updateKey("mac", { kind: "remove", agentId: "a1" })).toBe(K("a1"));
    expect(agentCodec.updateKey("mac", { kind: "upsert", agent: agent("a2") })).toBe(K("a2"));
    expect(agentCodec.updateKey("mac", { kind: "upsert" })).toBeNull();
    expect(agentCodec.updateKey("mac", null)).toBeNull();
  });

  it("prunes agents a full load didn't list", () => {
    const { host } = page(agent("a1"), agent("a2", { pendingPermissions: 1 }));
    const pruned = agentCodec.prune(host, new Set([K("a1")]));
    expect([...pruned.agents.keys()]).toEqual([K("a1")]);
    expect(pruned.malformed.size).toBe(0);
    expect(agentCodec.prune(pruned, new Set([K("a1")]))).toBe(pruned);
  });
});

describe("agent feed store", () => {
  const hostWith = (...agents: unknown[]) =>
    agentCodec.upsertPage(EMPTY_AGENTS, "mac", agents.map(entry), new Set()).host;

  it("merges hosts and answers whether a request is still listed", () => {
    const store = createAgentFeedStore();
    store.setHost("mac", hostWith(agent("a1", { pendingPermissions: [request("r1")] })));
    expect([...store.agents().keys()]).toEqual([K("a1")]);
    expect(store.hasRequest(K("a1"), "r1")).toBe(true);
    expect(store.hasRequest(K("a1"), "r2")).toBe(false);
    expect(store.hasRequest(K("zz"), "r1")).toBe(false);
  });

  it("reads empty and reports schema while an agent is malformed, then recovers", () => {
    const store = createAgentFeedStore();
    store.setHost("mac", hostWith(agent("a1"), agent("a2", { pendingPermissions: 1 })));
    expect(store.status().error).toBe("schema");
    expect(store.agents().size).toBe(0);
    store.setHost("mac", hostWith(agent("a1")));
    expect(store.status().error).toBeNull();
    expect(store.agents().size).toBe(1);
  });

  it("reports a failing host or a crash as connection; schema wins", () => {
    const store = createAgentFeedStore();
    store.setFailing("mac", true);
    expect(store.status().error).toBe("connection");
    store.setHost("pi", hostWith(agent("a1", { pendingPermissions: 1 })));
    expect(store.status().error).toBe("schema");
    store.setFailing("mac", false);
    store.dropHost("pi");
    expect(store.status().error).toBeNull();
    store.crash();
    expect(store.status().error).toBe("connection");
  });

  it("clears a crash when the boundary mounts fresh: the bar and the data recover together", () => {
    const store = createAgentFeedStore();
    store.setHost("mac", hostWith(agent("a1")));
    let calls = 0;
    store.subscribe(() => calls++);
    store.crash();
    expect(store.status().error).toBe("connection");
    expect(store.bar()).toBe("connection");
    expect(store.agents().size).toBe(0);
    store.recover();
    expect(store.status().error).toBeNull();
    expect(store.bar()).toBeNull();
    expect(store.agents().size).toBe(1);
    expect(calls).toBe(2);
    store.recover();
    expect(calls).toBe(2);
  });

  it("keeps a failing host's error through a crash recovery", () => {
    const store = createAgentFeedStore();
    store.setFailing("mac", true);
    store.crash();
    store.recover();
    expect(store.status().error).toBe("connection");
  });

  it("hides a dismissed bar until the error changes or follows a recovery", () => {
    const store = createAgentFeedStore();
    store.setFailing("mac", true);
    expect(store.bar()).toBe("connection");
    store.dismiss();
    expect(store.bar()).toBeNull();
    store.setFailing("mac", false);
    store.setFailing("mac", true);
    expect(store.bar()).toBe("connection");
  });

  it("is loaded per host after a full load, and ready from its first one until the host drops", () => {
    const store = createAgentFeedStore();
    expect(store.ready("mac")).toBe(false);
    store.setLoaded("mac", true);
    expect(store.loaded("mac")).toBe(true);
    expect(store.ready("mac")).toBe(true);
    store.setLoaded("mac", false);
    expect(store.loaded("mac")).toBe(false);
    expect(store.ready("mac")).toBe(true);
    store.dropHost("mac");
    expect(store.ready("mac")).toBe(false);
  });

  it("notifies listeners on changes and keeps the same map when nothing changed", () => {
    const store = createAgentFeedStore();
    let calls = 0;
    const off = store.subscribe(() => {
      calls += 1;
    });
    const host = hostWith(agent("a1"));
    store.setHost("mac", host);
    const first = store.agents();
    store.setHost("mac", host);
    expect(calls).toBe(1);
    expect(store.agents()).toBe(first);
    off();
    store.setFailing("mac", true);
    expect(calls).toBe(1);
  });
});

describe("Inbox bar", () => {
  it("shows the agent feed's error first, then the workspace feed's PR order", () => {
    expect(inboxBar("schema", "prSchema")).toEqual({ feed: "agent", text: AGENT_FEED_MESSAGES.schema });
    expect(inboxBar("connection", null)).toEqual({
      feed: "agent",
      text: "Agent requests unavailable: lost the connection to Paseo’s agent data. Open each workspace to answer.",
    });
    expect(inboxBar(null, "prSchema")).toEqual({
      feed: "workspace",
      text: "PR and CI status unavailable: Paseo’s workspace data changed. The rest of this view still works.",
    });
    expect(inboxBar(null, null)).toBeNull();
    expect(AGENT_FEED_MESSAGES.schema).toBe(
      "Agent requests unavailable: Paseo’s agent data changed. Open each workspace to answer.",
    );
  });
});

describe("agent feed list calls", () => {
  it("lists active agents only, on the subscribed first page and every further page", async () => {
    const calls: unknown[] = [];
    const subscription = { subscribe: () => () => {}, release: async () => {} };
    const page = { entries: [], pageInfo: { hasMore: false } };
    const fake = {
      list: async (options: unknown) => {
        calls.push(options);
        return { ...page, subscription };
      },
    };
    const deps = agentFeedCalls(() => fake);
    const query = { includeBackground: true as const, page: { limit: 200 } };
    expect(await deps.subscribe(query)).toBe(subscription);
    expect(await deps.list({ page: { limit: 200, cursor: "c2" } })).toMatchObject(page);
    expect(calls).toEqual([
      { includeBackground: true, page: { limit: 200 }, scope: "active", subscribe: {} },
      { page: { limit: 200, cursor: "c2" }, scope: "active" },
    ]);
  });

  it("asks for the client on every call, so a retry uses a new connection", async () => {
    let clients = 0;
    const deps = agentFeedCalls(() => {
      clients += 1;
      return { list: async () => ({ entries: [], pageInfo: { hasMore: false } }) };
    });
    await deps.list({ page: { limit: 1 } });
    await deps.list({ page: { limit: 1 } });
    expect(clients).toBe(2);
  });
});
