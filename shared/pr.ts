import { z } from "zod";
import { contains } from "./search";
import { isLightSurface } from "./status";

// Pull request and CI status from Paseo's raw workspace descriptor (`githubRuntime`). The field
// sits outside the sidebar-view contract, so every read goes through this guarded parser.

export type PrState = "open" | "draft" | "merged" | "closed";
export type CiState = "passed" | "failed" | "running";

export interface CiCounts {
  passing: number;
  failing: number;
  running: number;
}

export interface CiSummary {
  state: CiState;
  /** Null when only Paseo's `checksStatus` summary is known. */
  counts: CiCounts | null;
}

export type ReviewDecision = "approved" | "changes_requested" | "pending";
export type Mergeable = "MERGEABLE" | "CONFLICTING" | "UNKNOWN";

export interface PrInfo {
  number: number;
  url: string;
  title: string;
  state: PrState;
  ci: CiSummary | null;
  review: ReviewDecision | null;
  mergeable: Mergeable | null;
  /** The base branch name, or null when the forge doesn't say. */
  baseRef: string | null;
  /** Failing check names in descriptor order, without repeats. */
  failing: readonly string[];
}

export type PrParse =
  | { kind: "ok"; pr: PrInfo }
  | { kind: "none" }
  | { kind: "malformed"; reason: string };

// The fields we use from Paseo's WorkspaceGitHubRuntimePayloadSchema. Unknown extra fields pass.
const pullRequestSchema = z.object({
  number: z.number().nullish(),
  url: z.string(),
  title: z.string(),
  state: z.string(),
  isMerged: z.boolean(),
  isDraft: z.boolean().nullish(),
  checks: z.array(z.object({ name: z.string().optional(), status: z.string() })).nullish(),
  checksStatus: z.string().nullish(),
  baseRefName: z.string().nullish(),
  // Paseo's own schema catches an unknown mergeable as UNKNOWN; a review it doesn't know is none.
  mergeable: z
    .enum(["MERGEABLE", "CONFLICTING", "UNKNOWN"])
    .nullish()
    .catch("UNKNOWN"),
  reviewDecision: z.enum(["approved", "changes_requested", "pending"]).nullish().catch(null),
});
const runtimeSchema = z.object({ pullRequest: pullRequestSchema.nullish() }).nullish();

type PullRequest = z.infer<typeof pullRequestSchema>;

/** `/pull/N` (GitHub), `/pulls/N` (Gitea, Forgejo), `/-/merge_requests/N` (GitLab), as Paseo reads it. */
function urlNumber(url: string): number | null {
  const path = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*([^?#]*)/i.exec(url.trim())?.[1];
  if (path === undefined) return null;
  const match = /\/(?:pull|pulls|merge_requests)\/(\d+)(?:\/|$)/.exec(path);
  if (!match) return null;
  const number = Number.parseInt(match[1] as string, 10);
  return Number.isFinite(number) ? number : null;
}

function prState(pr: PullRequest): PrState {
  if (pr.isMerged || pr.state === "merged") return "merged";
  if (pr.state === "open") return pr.isDraft ? "draft" : "open";
  return "closed";
}

/**
 * Paseo's selectCheckSummary: checks when there are any, else the checksStatus summary. An
 * unknown checksStatus reads as running, the way Paseo's mapCheckStatus treats unknown checks.
 */
function ciSummary(pr: PullRequest): CiSummary | null {
  const checks = pr.checks ?? [];
  if (checks.length > 0) {
    const counts: CiCounts = { passing: 0, failing: 0, running: 0 };
    for (const check of checks) {
      if (check.status === "success") counts.passing += 1;
      else if (check.status === "failure") counts.failing += 1;
      // Skipped and cancelled are terminal and counted nowhere; anything unknown is pending.
      else if (check.status !== "skipped" && check.status !== "cancelled") counts.running += 1;
    }
    const state: CiState =
      counts.failing > 0 ? "failed" : counts.running === 0 ? "passed" : "running";
    return { state, counts };
  }
  switch (pr.checksStatus) {
    case "success":
      return { state: "passed", counts: null };
    case "failure":
      return { state: "failed", counts: null };
    case "none":
    case null:
    case undefined:
      return null;
    default:
      return { state: "running", counts: null };
  }
}

function failingChecks(pr: PullRequest): string[] {
  const names = new Set<string>();
  for (const check of pr.checks ?? [])
    if (check.status === "failure" && check.name !== undefined) names.add(check.name);
  return [...names];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parsePr(descriptor: unknown): PrParse {
  if (!isRecord(descriptor)) return { kind: "malformed", reason: "workspace is not an object" };
  const parsed = runtimeSchema.safeParse(descriptor.githubRuntime);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const path = ["githubRuntime", ...(issue?.path ?? [])].join(".");
    return { kind: "malformed", reason: `${path}: ${issue?.message ?? "invalid"}` };
  }
  const pr = parsed.data?.pullRequest;
  if (!pr) return { kind: "none" };
  const fromUrl = urlNumber(pr.url);
  if (fromUrl === null) return { kind: "none" };
  return {
    kind: "ok",
    pr: {
      number: pr.number ?? fromUrl,
      url: pr.url,
      title: pr.title,
      state: prState(pr),
      ci: ciSummary(pr),
      review: pr.reviewDecision ?? null,
      mergeable: pr.mergeable ?? null,
      baseRef: pr.baseRefName ?? null,
      failing: failingChecks(pr),
    },
  };
}

function sameCi(left: CiSummary | null, right: CiSummary | null): boolean {
  if (left === null || right === null) return left === right;
  if (left.state !== right.state) return false;
  if (left.counts === null || right.counts === null) return left.counts === right.counts;
  return (
    left.counts.passing === right.counts.passing &&
    left.counts.failing === right.counts.failing &&
    left.counts.running === right.counts.running
  );
}

export function samePr(left: PrInfo, right: PrInfo): boolean {
  return (
    left.number === right.number &&
    left.url === right.url &&
    left.title === right.title &&
    left.state === right.state &&
    sameCi(left.ci, right.ci) &&
    left.review === right.review &&
    left.mergeable === right.mergeable &&
    left.baseRef === right.baseRef &&
    left.failing.length === right.failing.length &&
    left.failing.every((name, index) => name === right.failing[index])
  );
}

// ------------------------------------------------------------------ per-host feed state

/** One host's PRs by workspace ref key, and the workspaces whose PR field didn't parse. */
export interface HostPrs {
  prs: ReadonlyMap<string, PrInfo>;
  malformed: ReadonlySet<string>;
}

export const EMPTY_HOST: HostPrs = { prs: new Map(), malformed: new Set() };

/** Paseo's normalizeWorkspaceOpaqueId as the app applies it: trimmed, unless that leaves nothing. */
function workspaceId(id: string): string {
  return id.trim() || id;
}

/** The workspace ref key, `JSON.stringify([hostId, id])`, the same key the sidebar refs carry. */
export function workspaceKey(serverId: string, id: string): string {
  return JSON.stringify([serverId, workspaceId(id)]);
}

/** The ref key and the parse. A descriptor without an id is malformed under one key per host. */
function entry(serverId: string, descriptor: unknown): { key: string; result: PrParse } {
  const id = isRecord(descriptor) && typeof descriptor.id === "string" ? descriptor.id : null;
  return {
    key: id === null ? JSON.stringify([serverId, null]) : workspaceKey(serverId, id),
    result: id === null ? { kind: "malformed", reason: "workspace has no id" } : parsePr(descriptor),
  };
}

interface Draft {
  prs: Map<string, PrInfo>;
  malformed: Set<string>;
}

function put(draft: Draft, key: string, result: PrParse, previous: HostPrs): void {
  draft.prs.delete(key);
  draft.malformed.delete(key);
  if (result.kind === "malformed") draft.malformed.add(key);
  else if (result.kind === "ok") {
    const old = previous.prs.get(key);
    draft.prs.set(key, old && samePr(old, result.pr) ? old : result.pr);
  }
}

/** A host's state from a full list. Entries equal to `previous` keep their identity. */
export function snapshotHost(
  serverId: string,
  descriptors: readonly unknown[],
  previous: HostPrs = EMPTY_HOST,
): HostPrs {
  const draft: Draft = { prs: new Map(), malformed: new Set() };
  for (const descriptor of descriptors) {
    const { key, result } = entry(serverId, descriptor);
    put(draft, key, result, previous);
  }
  return draft;
}

function unchanged(host: HostPrs, key: string, result: PrParse): boolean {
  const old = host.prs.get(key);
  const wasMalformed = host.malformed.has(key);
  if (result.kind === "ok") return old !== undefined && !wasMalformed && samePr(old, result.pr);
  if (result.kind === "none") return old === undefined && !wasMalformed;
  return wasMalformed;
}

/** One added or changed workspace. Returns `host` itself when nothing it shows changed. */
export function upsertHost(host: HostPrs, serverId: string, descriptor: unknown): HostPrs {
  return upsertPage(host, serverId, [descriptor]).host;
}

/**
 * A page of a full list applied over `host`, leaving the keys in `skip` alone. Returns the keys
 * the page lists, and `host` itself when nothing it shows changed.
 */
export function upsertPage(
  host: HostPrs,
  serverId: string,
  descriptors: readonly unknown[],
  skip: ReadonlySet<string> = new Set(),
): { host: HostPrs; keys: string[] } {
  let draft: Draft | null = null;
  const keys: string[] = [];
  for (const descriptor of descriptors) {
    const { key, result } = entry(serverId, descriptor);
    keys.push(key);
    if (skip.has(key) || unchanged(draft ?? host, key, result)) continue;
    draft ??= { prs: new Map(host.prs), malformed: new Set(host.malformed) };
    put(draft, key, result, host);
  }
  return { host: draft ?? host, keys };
}

/** Drops every workspace whose key isn't in `keep`. Returns `host` itself when none is dropped. */
export function pruneHost(host: HostPrs, keep: ReadonlySet<string>): HostPrs {
  const gone = (key: string) => !keep.has(key);
  if (![...host.prs.keys()].some(gone) && ![...host.malformed].some(gone)) return host;
  return {
    prs: new Map([...host.prs].filter(([key]) => keep.has(key))),
    malformed: new Set([...host.malformed].filter((key) => keep.has(key))),
  };
}

export function removeFromHost(host: HostPrs, serverId: string, id: string): HostPrs {
  const key = workspaceKey(serverId, id);
  if (!host.prs.has(key) && !host.malformed.has(key)) return host;
  const prs = new Map(host.prs);
  const malformed = new Set(host.malformed);
  prs.delete(key);
  malformed.delete(key);
  return { prs, malformed };
}

/** The workspace id a `workspace_update` payload is about, or null. */
export function updateWorkspaceId(update: unknown): string | null {
  if (!isRecord(update)) return null;
  if (update.kind === "remove") return typeof update.id === "string" ? workspaceId(update.id) : null;
  if (update.kind === "upsert" && isRecord(update.workspace))
    return typeof update.workspace.id === "string" ? workspaceId(update.workspace.id) : null;
  return null;
}

/** Applies a `workspace_update` payload. Kinds it doesn't know leave the host unchanged. */
export function applyUpdate(host: HostPrs, serverId: string, update: unknown): HostPrs {
  if (!isRecord(update)) return host;
  if (update.kind === "upsert") return upsertHost(host, serverId, update.workspace);
  if (update.kind === "remove" && typeof update.id === "string")
    return removeFromHost(host, serverId, update.id);
  return host;
}

// ------------------------------------------------------------------ feed errors

export type FeedErrorKind = "schema" | "connection";

export const FEED_MESSAGES: Record<FeedErrorKind, string> = {
  schema: "PR and CI status unavailable: Paseo’s workspace data changed. Folders still work.",
  connection:
    "PR and CI status unavailable: lost the connection to Paseo’s workspace data. Folders still work.",
};

/** Schema changed wins over connection lost. */
export function feedError(input: { malformed: boolean; failing: boolean }): FeedErrorKind | null {
  if (input.malformed) return "schema";
  return input.failing ? "connection" : null;
}

/** The feed's error, numbered so a dismissed bar returns once the error changes. */
export interface FeedStatus {
  error: FeedErrorKind | null;
  /** Bumped when the error kind changes, or when an error follows a recovery. */
  episode: number;
  /** The error before a clear that wasn't a recovery, so its return continues the episode. */
  last: FeedErrorKind | null;
}

/**
 * `recovery` is false when the error cleared because a host went offline: the same error
 * coming back with the host is the same episode, so a dismissed bar stays hidden.
 */
export function nextFeedStatus(
  previous: FeedStatus,
  error: FeedErrorKind | null,
  recovery = true,
): FeedStatus {
  if (previous.error === error) return previous;
  if (error === null)
    return { error, episode: previous.episode, last: recovery ? null : previous.error };
  const episode = error === previous.last ? previous.episode : previous.episode + 1;
  return { error, episode, last: error };
}

const RETRY_FIRST_MS = 2000;
const RETRY_MAX_MS = 60_000;

/** Wait before retry number `attempt` (from 0): 2 s doubling to 60 s. */
export function retryDelay(attempt: number): number {
  return Math.min(RETRY_FIRST_MS * 2 ** Math.min(attempt, 16), RETRY_MAX_MS);
}

// ------------------------------------------------------------------ feed store

/**
 * Every online host's PRs plus the feed's error, outside React so each row can select its own
 * entry. While the feed is in error every row reads null and search gets no PR numbers, on
 * healthy hosts too, so the state stays legible.
 */
export interface PrFeedStore {
  subscribe(listener: () => void): () => void;
  /** The workspace's PR by ref key; null for every workspace while the feed is in error. */
  pr(workspaceKey: string): PrInfo | null;
  /** Workspace ref key → `#N` for search; empty while the feed is in error. */
  searchText(): ReadonlyMap<string, string>;
  status(): FeedStatus;
  /** The error the bar shows, or null when healthy or dismissed for this error. */
  bar(): FeedErrorKind | null;
  /** Hides the bar until the error kind changes or a recovery is followed by a new failure. */
  dismiss(): void;
  host(serverId: string): HostPrs;
  setHost(serverId: string, host: HostPrs): void;
  setFailing(serverId: string, failing: boolean): void;
  /** Forgets a host that went offline: it contributes nothing and is not an error. */
  dropHost(serverId: string): void;
  /** The feed threw while rendering. */
  crash(): void;
}

const NO_TEXT: ReadonlyMap<string, string> = new Map();

function sameText(text: ReadonlyMap<string, string>, prs: ReadonlyMap<string, PrInfo>): boolean {
  if (text.size !== prs.size) return false;
  for (const [key, pr] of prs) if (text.get(key) !== prSearchText(pr)) return false;
  return true;
}

export function createPrFeedStore(): PrFeedStore {
  const hosts = new Map<string, HostPrs>();
  const failing = new Set<string>();
  const listeners = new Set<() => void>();
  let crashed = false;
  let merged = new Map<string, PrInfo>();
  // Kept while the PR numbers stay the same, so CI ticks don't re-run a search.
  let text: ReadonlyMap<string, string> = NO_TEXT;
  let textStale = false;
  let status: FeedStatus = { error: null, episode: 0, last: null };
  let dismissed: number | null = null;

  const notify = () => {
    for (const listener of [...listeners]) listener();
  };
  const changed = (prsChanged: boolean, recovery = true) => {
    if (prsChanged) {
      merged = new Map();
      for (const host of hosts.values()) for (const [key, pr] of host.prs) merged.set(key, pr);
      textStale = true;
    }
    const malformed = [...hosts.values()].some((host) => host.malformed.size > 0);
    const next = nextFeedStatus(
      status,
      feedError({ malformed, failing: crashed || failing.size > 0 }),
      recovery,
    );
    if (!prsChanged && next === status) return;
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
    pr: (workspaceKey) => (status.error ? null : (merged.get(workspaceKey) ?? null)),
    searchText() {
      if (status.error) return NO_TEXT;
      if (textStale && !sameText(text, merged))
        text = new Map([...merged].map(([key, pr]) => [key, prSearchText(pr)]));
      textStale = false;
      return text;
    },
    status: () => status,
    bar: () => (dismissed === status.episode ? null : status.error),
    dismiss() {
      if (status.error === null || dismissed === status.episode) return;
      dismissed = status.episode;
      notify();
    },
    host: (serverId) => hosts.get(serverId) ?? EMPTY_HOST,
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
      changed(had, false);
    },
    crash() {
      crashed = true;
      changed(false);
    },
  };
}

// ------------------------------------------------------------------ display text

const STATE_LABELS: Record<PrState, string> = {
  open: "Open",
  draft: "Draft",
  merged: "Merged",
  closed: "Closed",
};

export function prStateLabel(state: PrState): string {
  return STATE_LABELS[state];
}

/** The muted word after `#N`; open says nothing. */
export function prStateWord(state: PrState): string | null {
  return state === "open" ? null : state;
}

export function prTooltip(pr: PrInfo): string {
  return `#${pr.number} · ${STATE_LABELS[pr.state]}\n${pr.title}`;
}

const CI_FALLBACK: Record<CiState, string> = {
  passed: "Checks passing",
  failed: "Checks failing",
  running: "Checks running",
};

/** "1 failing, 2 passing", or "3 checks passing" when only one kind is present. */
export function ciTooltip(ci: CiSummary): string {
  if (!ci.counts) return CI_FALLBACK[ci.state];
  const parts = (
    [
      [ci.counts.failing, "failing"],
      [ci.counts.running, "running"],
      [ci.counts.passing, "passing"],
    ] as const
  ).filter(([count]) => count > 0);
  if (parts.length === 0) return CI_FALLBACK[ci.state];
  if (parts.length === 1) {
    const [count, word] = parts[0] as readonly [number, string];
    return `${count} check${count === 1 ? "" : "s"} ${word}`;
  }
  return parts.map(([count, word]) => `${count} ${word}`).join(", ");
}

/** Appended to a workspace row's accessible label. */
export function prAccessibility(pr: PrInfo): string {
  const ci = pr.ci ? `, ${ciTooltip(pr.ci)}` : "";
  return `, pull request ${pr.number} ${STATE_LABELS[pr.state].toLowerCase()}${ci}`;
}

/** What search matches a PR by: `#N`, so `#412` and `412` both find it. */
export function prSearchText(pr: PrInfo): string {
  return `#${pr.number}`;
}

/** Whether any search term matches the PR number; Compact shows `#N` only then. */
export function prNumberMatches(pr: PrInfo, terms: readonly string[]): boolean {
  const text = prSearchText(pr);
  return terms.some((term) => contains(text, term));
}

// ------------------------------------------------------------------ glyphs and colours

/** Paseo's merged colour; PluginTheme has no token for it, the same as the status dots. */
export const MERGED_COLORS = { dark: "#a890d5", light: "#7347af" } as const;

const PR_GLYPHS: Record<PrState, string> = {
  open: "GitPullRequest",
  draft: "GitPullRequestDraft",
  merged: "GitMerge",
  closed: "GitPullRequestClosed",
};

export function prGlyph(state: PrState): string {
  return PR_GLYPHS[state];
}

export function prColor(
  state: PrState,
  colors: { surface0: string; foregroundMuted: string; statusSuccess: string; statusDanger: string },
): string {
  switch (state) {
    case "open":
      return colors.statusSuccess;
    case "draft":
      return colors.foregroundMuted;
    case "merged":
      return isLightSurface(colors.surface0) ? MERGED_COLORS.light : MERGED_COLORS.dark;
    case "closed":
      return colors.statusDanger;
  }
}

const CI_GLYPHS: Record<CiState, string> = {
  passed: "CircleCheck",
  failed: "CircleX",
  running: "CircleDashed",
};

export function ciGlyph(state: CiState): string {
  return CI_GLYPHS[state];
}

export function ciColor(
  state: CiState,
  colors: { statusSuccess: string; statusDanger: string; statusWarning: string },
): string {
  if (state === "passed") return colors.statusSuccess;
  return state === "failed" ? colors.statusDanger : colors.statusWarning;
}
