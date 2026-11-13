import type { AgentFeedEntry, PermissionRequest } from "./agent-feed";
import type { AgentDetail } from "./entities";
import { type GitInfo, archiveRisk } from "./git";
import {
  permissionButtons,
  requestExcerpt,
  requestIcon,
  requestSearchText,
  requestTitle,
} from "./permissions";
import { type CiState, type FeedHealth, type PrInfo, ciGlyph, ciTooltip } from "./pr";
import { RETRY_PROMPT, agentsByWorkspace, primaryAgent } from "./prompts";
import {
  type LinePart,
  type QueueAction,
  type QueueRow,
  SEPARATOR,
  type Tone,
  lineText,
  text,
} from "./queues";
import type { Indicator } from "./status";
import type { WorkspaceInfo, WorkspaceNode } from "./tree";
import {
  type SectionNode,
  type ViewInput,
  activeWorkspaces,
  flatDetail,
  nodeReuser,
  relativeTime,
  sectionNode,
  shortName,
  titleOf,
  workspaceRow,
} from "./views";

// Inbox: the agents stopped on you, what each asks, and the answers the sidebar can give in
// place. No held rows: answering removes a row by design, and new requests join at the bottom.

export type InboxSectionId = "requests" | "failed" | "chat" | "finished" | "needs";

const SECTIONS: Record<InboxSectionId, { label: string; icon: string; tone: Indicator }> = {
  requests: { label: "Requests", icon: "CircleAlert", tone: "needs_input" },
  failed: { label: "Failed", icon: "CircleX", tone: "failed" },
  chat: { label: "Asked in chat", icon: "MessageSquare", tone: "needs_input" },
  finished: { label: "Finished, unread", icon: "CircleCheck", tone: "attention" },
  // Requests and Asked in chat while the agent feed is in error.
  needs: { label: "Needs input", icon: "CircleAlert", tone: "needs_input" },
};

export function inboxSectionKey(id: InboxSectionId): string {
  return `section:inbox:${id}`;
}

export interface InboxInput extends ViewInput {
  /** PRs by workspace ref key; empty while the PR family is in error. */
  prs: ReadonlyMap<string, PrInfo>;
  /** Git state by workspace ref key, for the row menu's archive risk. */
  gits: ReadonlyMap<string, GitInfo>;
  health: FeedHealth;
  /** Agent snapshots: background, mode, attention, status, and the refs to answer through. */
  agents: readonly AgentDetail[];
  /** Agent feed entries by agent ref key; null while the agent feed is in error. */
  feed: ReadonlyMap<string, AgentFeedEntry> | null;
  /** Every online host's agent feed has had its first full load. */
  ready: boolean;
  /**
   * Workspaces with a request answered from here. Their request rows the feed dropped keep their
   * place from `previous` while the workspace shows needs input, instead of Asked in chat.
   */
  answered: ReadonlySet<string>;
}

export interface InboxResult {
  sections: SectionNode[];
  /** Requests and Asked in chat wait for the agent feed: one "Loading requests…" row. */
  loading: boolean;
  /** The agent feed is in error: one Needs input section, no request rows. */
  degraded: boolean;
  /** Search text by row key: request texts and Failed rows' error text. */
  searchText: ReadonlyMap<string, string>;
  /** Visible agents that are running, for the empty state and the footer. */
  working: number;
}

/** A request's wait: the agent's attention time, else the workspace's status time. */
export function waitTime(entry: AgentFeedEntry | null, workspace: WorkspaceInfo): number | null {
  return entry?.attentionAt ?? workspace.statusEnteredAt;
}

const FAILED_TEXT = "Agent stopped with an error";
const CHAT_TEXT = "The question is in the chat.";

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Oldest first; an unknown time sorts last. */
function oldest(left: number | null, right: number | null): number {
  return (left ?? Infinity) - (right ?? Infinity);
}

function byKey(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function warning(icon: string, line: string): LinePart[] {
  return [
    { kind: "glyph", icon, tone: "warning", text: null, tooltip: line },
    text(line, "warning"),
  ];
}

interface Context {
  input: InboxInput;
  byKey: ReadonlyMap<string, WorkspaceInfo>;
  agentsOf: ReadonlyMap<string, readonly AgentDetail[]>;
  /** Coordinator workspace key → its direct workers. */
  workersOf: ReadonlyMap<string, readonly WorkspaceInfo[]>;
}

/** "Holds up <coordinator>" for a worker; "Coordinator: N workers wait on this" otherwise. */
function holdsUp(context: Context, workspace: WorkspaceInfo): LinePart[] | undefined {
  const coordinatorKey = context.input.coordinators.get(workspace.key);
  const coordinator = coordinatorKey === undefined ? undefined : context.byKey.get(coordinatorKey);
  if (coordinator) return warning("CornerDownRight", `Holds up ${titleOf(coordinator)}`);
  let waiting = 0;
  const seen = new Set<string>([workspace.key]);
  const visit = (key: string) => {
    for (const worker of context.workersOf.get(key) ?? []) {
      if (seen.has(worker.key)) continue;
      seen.add(worker.key);
      if (worker.indicator !== "done") waiting += 1;
      visit(worker.key);
    }
  };
  visit(workspace.key);
  return waiting > 0
    ? warning("Workflow", `Coordinator: ${plural(waiting, "worker")} wait on this`)
    : undefined;
}

function contextLine(context: Context, workspace: WorkspaceInfo): LinePart[] {
  const line = context.input.index.context.get(workspace.projectKey);
  return line === undefined ? [] : [text(line)];
}

function tooltipOf(row: Omit<QueueRow, "tooltip">): string {
  return [
    lineText(row.line2),
    row.excerpt?.text ?? null,
    row.line3?.text ?? null,
    row.line3Parts ? lineText(row.line3Parts.filter((part) => part.kind !== "glyph")) : null,
  ]
    .filter((line) => line)
    .join("\n");
}

function queueRow(row: Omit<QueueRow, "tooltip">): QueueRow {
  const clean = Object.fromEntries(
    Object.entries(row).filter(([, value]) => value !== undefined),
  ) as Omit<QueueRow, "tooltip">;
  return { ...clean, tooltip: tooltipOf(row) };
}

function rowFor(
  context: Context,
  workspace: WorkspaceInfo,
  key: string,
  since: number | null,
  queue: QueueRow,
): WorkspaceNode {
  const { input } = context;
  const detail = { ...flatDetail(input, context.byKey, workspace, "status"), since };
  // The row menu's archive warns with this; unknown while the git family is in error.
  const risk = input.health.git
    ? archiveRisk(input.prs.get(workspace.key) ?? null, input.gits.get(workspace.key) ?? null)
    : null;
  return workspaceRow(workspace, key, { detail, queue: risk ? { ...queue, risk } : queue });
}

function requestRow(
  context: Context,
  workspace: WorkspaceInfo,
  agent: AgentDetail,
  request: PermissionRequest,
  wait: number | null,
): WorkspaceNode {
  const name = context.input.index.projectName.get(workspace.projectKey);
  const excerpt = requestExcerpt(request);
  const actions = permissionButtons(request).map(
    (button): QueueAction =>
      button.answer.kind === "respond"
        ? {
            id: "respond",
            label: button.label,
            icon: null,
            kind: button.kind,
            agentKey: agent.key,
            requestId: request.id,
            response: button.answer.response,
          }
        : { id: "openAgent", label: button.label, icon: null, kind: button.kind, agentKey: agent.key },
  );
  const queue = queueRow({
    title: requestTitle(request),
    lead: { icon: requestIcon(request.kind), tone: "needs_input" },
    chip: agent.currentModeId === "plan" ? "plan" : undefined,
    line2: [
      text(titleOf(workspace)),
      ...(name === undefined ? [] : [SEPARATOR, text(shortName(name))]),
    ],
    excerpt: excerpt ? { ...excerpt, tone: null } : undefined,
    line3: null,
    line3Parts: holdsUp(context, workspace),
    action: null,
    actions,
    opensAgent: agent.key,
    fixed: true,
  });
  return rowFor(
    context,
    workspace,
    `${inboxSectionKey("requests")}/${agent.key}/${request.id}`,
    wait,
    queue,
  );
}

/** Retry to the agent that stopped, unless it waits on a request: a send would clear it. */
function failedRow(context: Context, workspace: WorkspaceInfo): { node: WorkspaceNode; error: string } {
  const { feed } = context.input;
  const agent = primaryAgent(context.agentsOf.get(workspace.key) ?? [], workspace.key, "retry");
  const entry = agent && feed ? (feed.get(agent.key) ?? null) : null;
  const error = entry?.lastError?.trim() ? entry.lastError : FAILED_TEXT;
  const waits =
    agent !== null && ((entry?.requests.length ?? 0) > 0 || agent.attentionReason === "permission");
  const actions: QueueAction[] = [];
  if (agent !== null && !waits)
    actions.push({
      id: "prompt",
      label: "Retry",
      icon: "RotateCw",
      kind: "primary",
      prompt: RETRY_PROMPT,
      agentKey: agent.key,
    });
  actions.push({ id: "review", label: "Open", icon: null, kind: "ghost" });
  const queue = queueRow({
    line2: contextLine(context, workspace),
    excerpt: { text: error, mono: false, tone: "danger" },
    line3: null,
    line3Parts: holdsUp(context, workspace),
    action: null,
    actions,
  });
  const key = `${inboxSectionKey("failed")}/${workspace.key}`;
  return { node: rowFor(context, workspace, key, workspace.statusEnteredAt, queue), error };
}

function chatRow(context: Context, workspace: WorkspaceInfo, section: "chat" | "needs"): WorkspaceNode {
  const asking = primaryAgent(
    (context.agentsOf.get(workspace.key) ?? []).filter((agent) => agent.requiresAttention),
    workspace.key,
    "prompt",
  );
  const action: QueueAction = asking
    ? { id: "openAgent", label: "Open to answer", icon: null, kind: "primary", agentKey: asking.key }
    : { id: "review", label: "Open to answer", icon: null, kind: "primary" };
  const queue = queueRow({
    line2: contextLine(context, workspace),
    line3: { text: CHAT_TEXT, tone: "muted" },
    action,
  });
  const key = `${inboxSectionKey(section)}/${workspace.key}`;
  return rowFor(context, workspace, key, workspace.statusEnteredAt, queue);
}

function finishedRow(context: Context, workspace: WorkspaceInfo): WorkspaceNode {
  const pr = context.input.prs.get(workspace.key) ?? null;
  const parts: LinePart[] = [];
  if (pr) {
    parts.push({ kind: "pr", pr, words: true });
    if (pr.ci)
      parts.push({
        kind: "glyph",
        icon: ciGlyph(pr.ci.state),
        tone: CI_TONES[pr.ci.state],
        text: null,
        tooltip: ciTooltip(pr.ci),
      });
  }
  parts.push(...contextLine(context, workspace));
  const queue = queueRow({
    line2: parts,
    line3: null,
    action: { id: "review", label: "Review", icon: null, kind: "primary" },
  });
  const key = `${inboxSectionKey("finished")}/${workspace.key}`;
  return rowFor(context, workspace, key, workspace.statusEnteredAt, queue);
}

/** The CI glyph's tone, as `ciColor` colours it. */
const CI_TONES: Record<CiState, Tone> = { passed: "success", failed: "danger", running: "warning" };

function byStatusTime(left: WorkspaceInfo, right: WorkspaceInfo): number {
  return oldest(left.statusEnteredAt, right.statusEnteredAt) || byKey(left.key, right.key);
}

/**
 * Inbox's sections, empty ones left out. Until the agent feed has loaded, Requests and Asked in
 * chat wait; while it is in error they merge into Needs input. Nodes and sections equal to ones
 * in `previous` keep that identity.
 */
export function inboxSections(input: InboxInput, previous: InboxResult | null = null): InboxResult {
  const workspaces = activeWorkspaces(input);
  const workspaceByKey = new Map(workspaces.map((workspace) => [workspace.key, workspace]));
  const workersOf = new Map<string, WorkspaceInfo[]>();
  for (const workspace of workspaces) {
    const coordinator = input.coordinators.get(workspace.key);
    if (coordinator === undefined || !workspaceByKey.has(coordinator)) continue;
    const list = workersOf.get(coordinator) ?? [];
    list.push(workspace);
    workersOf.set(coordinator, list);
  }
  const visible = input.agents.filter((agent) => !agent.background);
  const context: Context = {
    input,
    byKey: workspaceByKey,
    agentsOf: agentsByWorkspace(visible),
    workersOf,
  };
  const degraded = input.feed === null;
  const loading = !degraded && !input.ready;
  const searchText = new Map<string, string>();
  const lists = new Map<InboxSectionId, WorkspaceNode[]>();

  if (input.feed !== null && !loading) {
    const requests: { node: WorkspaceNode; wait: number | null; agent: string; index: number }[] = [];
    for (const agent of visible) {
      const entry = input.feed.get(agent.key);
      const workspace = workspaceByKey.get(agent.workspaceKey);
      if (!entry || !workspace) continue;
      const wait = waitTime(entry, workspace);
      entry.requests.forEach((request, index) => {
        const node = requestRow(context, workspace, agent, request, wait);
        searchText.set(node.key, requestSearchText(request));
        requests.push({ node, wait, agent: agent.key, index });
      });
    }
    const listed = new Set(requests.map((request) => request.node.key));
    for (const node of previous ? sectionRows(previous.sections, "requests") : []) {
      const workspace = workspaceByKey.get(node.workspaceKey);
      if (listed.has(node.key) || !input.answered.has(node.workspaceKey)) continue;
      if (workspace?.indicator !== "needs_input") continue;
      const search = previous?.searchText.get(node.key);
      if (search !== undefined) searchText.set(node.key, search);
      // Ahead of the agent's remaining requests: it was answered first.
      requests.push({ node, wait: node.detail?.since ?? null, agent: node.queue?.opensAgent ?? "", index: -1 });
    }
    requests.sort(
      (left, right) =>
        oldest(left.wait, right.wait) ||
        byKey(left.agent, right.agent) ||
        left.index - right.index ||
        byKey(left.node.workspaceKey, right.node.workspaceKey),
    );
    lists.set("requests", requests.map((request) => request.node));
    const asked = new Set(requests.map((request) => request.node.workspaceKey));
    lists.set(
      "chat",
      workspaces
        .filter((workspace) => workspace.indicator === "needs_input" && !asked.has(workspace.key))
        .sort(byStatusTime)
        .map((workspace) => chatRow(context, workspace, "chat")),
    );
  }
  if (degraded)
    lists.set(
      "needs",
      workspaces
        .filter((workspace) => workspace.indicator === "needs_input")
        .sort(byStatusTime)
        .map((workspace) => chatRow(context, workspace, "needs")),
    );
  lists.set(
    "failed",
    workspaces
      .filter((workspace) => workspace.indicator === "failed")
      .sort(byStatusTime)
      .map((workspace) => {
        const { node, error } = failedRow(context, workspace);
        searchText.set(node.key, error);
        return node;
      }),
  );
  lists.set(
    "finished",
    workspaces
      .filter((workspace) => workspace.indicator === "attention")
      .sort(byStatusTime)
      .map((workspace) => finishedRow(context, workspace)),
  );

  const reuse = nodeReuser(previous?.sections ?? []);
  const order: InboxSectionId[] = degraded
    ? ["needs", "failed", "finished"]
    : ["requests", "failed", "chat", "finished"];
  const sections: SectionNode[] = [];
  for (const id of order) {
    const rows = lists.get(id);
    if (!rows || rows.length === 0) continue;
    const definition = SECTIONS[id];
    sections.push(
      reuse(
        sectionNode(inboxSectionKey(id), definition.label, definition.icon, rows.map(reuse), {
          tone: definition.tone,
        }),
      ),
    );
  }
  const working = visible.filter((agent) => agent.status === "running").length;
  return { sections, loading, degraded, searchText, working };
}

function sectionRows(sections: readonly SectionNode[], id: InboxSectionId): readonly WorkspaceNode[] {
  return sections.find((section) => section.key === inboxSectionKey(id))?.children ?? [];
}

const STOPPED: readonly string[] = ["failed", "chat", "needs"].map((id) =>
  inboxSectionKey(id as InboxSectionId),
);

/** "<N> agents stopped on you · oldest <wait>", from the rows listed; "" when none. */
export function inboxStrip(sections: readonly SectionNode[], now: number): string {
  const agents = new Set<string>();
  let rows = 0;
  let first: number | null = null;
  const consider = (at: number | null) => {
    if (at !== null && (first === null || at < first)) first = at;
  };
  for (const section of sections) {
    if (section.key === inboxSectionKey("requests"))
      for (const node of section.children) {
        if (node.queue?.opensAgent) agents.add(node.queue.opensAgent);
        consider(node.detail?.since ?? null);
      }
    else if (STOPPED.includes(section.key))
      for (const node of section.children) {
        rows += 1;
        consider(node.detail?.since ?? null);
      }
  }
  const count = agents.size + rows;
  if (count === 0) return "";
  const head = `${plural(count, "agent")} stopped on you`;
  return first === null ? head : `${head} · oldest ${relativeTime(first, now)}`;
}

export function inboxEmpty(state: { searching: boolean; working: number }): {
  title: string;
  body: string | null;
} {
  if (state.searching) return { title: "No matches", body: null };
  return { title: "Nothing is waiting on you", body: `${plural(state.working, "agent")} working.` };
}

/** When only Finished, unread has rows: nothing is stopped on you. */
export function inboxFooter(sections: readonly SectionNode[], working: number): string | null {
  const finished = inboxSectionKey("finished");
  if (sections.length === 0 || sections.some((section) => section.key !== finished)) return null;
  return `No agent is stopped on you. ${plural(working, "agent")} working.`;
}

/** Where Answer lands: the workspace's first request row, else its Asked in chat row. */
export function answerTarget(sections: readonly SectionNode[], workspaceKey: string): string | null {
  for (const id of ["requests", "chat", "needs"] as const) {
    const section = sections.find((item) => item.key === inboxSectionKey(id));
    const node = section?.children.find((child) => child.workspaceKey === workspaceKey);
    if (node) return node.key;
  }
  return null;
}
