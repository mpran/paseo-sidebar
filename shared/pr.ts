import { z } from "zod";
import { type GitInfo, type GitParse, parseGit, sameGit } from "./git";
import type { QueueMode } from "./layout";
import { parsePlacementKey } from "./placement";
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
  /** The head branch name, or null when the forge doesn't say. */
  headRef: string | null;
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
  headRefName: z.string().nullish(),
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
/**
 * Whether the descriptor says anything about PRs: not without `githubRuntime`, with forge
 * features off, or with a forge error. An unknown PR isn't "no PR".
 */
function prUnknownIn(descriptor: Record<string, unknown>): boolean {
  const runtime = descriptor.githubRuntime;
  if (!isRecord(runtime)) return true;
  return runtime.featuresEnabled === false || (runtime.error !== undefined && runtime.error !== null);
}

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
      headRef: pr.headRefName ?? null,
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
    left.headRef === right.headRef &&
    left.failing.length === right.failing.length &&
    left.failing.every((name, index) => name === right.failing[index])
  );
}

// ------------------------------------------------------------------ per-host feed state

/**
 * One host's workspace descriptors by ref key in two families that fail apart: PRs, and git with
 * scripts. `malformed` and `gitMalformed` hold the keys whose family didn't parse; `prUnknown` the
 * keys whose descriptor can't say whether there's a PR.
 */
export interface HostPrs {
  prs: ReadonlyMap<string, PrInfo>;
  malformed: ReadonlySet<string>;
  prUnknown: ReadonlySet<string>;
  git: ReadonlyMap<string, GitInfo>;
  gitMalformed: ReadonlySet<string>;
}

export const EMPTY_HOST: HostPrs = {
  prs: new Map(),
  malformed: new Set(),
  prUnknown: new Set(),
  git: new Map(),
  gitMalformed: new Set(),
};

/** Paseo's normalizeWorkspaceOpaqueId as the app applies it: trimmed, unless that leaves nothing. */
function workspaceId(id: string): string {
  return id.trim() || id;
}

/** The workspace ref key, `JSON.stringify([hostId, id])`, the same key the sidebar refs carry. */
export function workspaceKey(serverId: string, id: string): string {
  return JSON.stringify([serverId, workspaceId(id)]);
}

interface Entry {
  key: string;
  pr: PrParse;
  unknown: boolean;
  git: GitParse;
}

/** The ref key and both parses. A descriptor without an id is malformed under one key per host. */
function entry(serverId: string, descriptor: unknown): Entry {
  const id = isRecord(descriptor) && typeof descriptor.id === "string" ? descriptor.id : null;
  if (id === null) {
    const reason = "workspace has no id";
    return {
      key: JSON.stringify([serverId, null]),
      pr: { kind: "malformed", reason },
      unknown: false,
      git: { kind: "malformed", reason },
    };
  }
  return {
    key: workspaceKey(serverId, id),
    pr: parsePr(descriptor),
    unknown: prUnknownIn(descriptor as Record<string, unknown>),
    git: parseGit(descriptor),
  };
}

interface Draft {
  prs: Map<string, PrInfo>;
  malformed: Set<string>;
  prUnknown: Set<string>;
  git: Map<string, GitInfo>;
  gitMalformed: Set<string>;
}

function draftOf(host: HostPrs): Draft {
  return {
    prs: new Map(host.prs),
    malformed: new Set(host.malformed),
    prUnknown: new Set(host.prUnknown),
    git: new Map(host.git),
    gitMalformed: new Set(host.gitMalformed),
  };
}

function put(draft: Draft, { key, pr, unknown, git }: Entry, previous: HostPrs): void {
  draft.prs.delete(key);
  draft.malformed.delete(key);
  if (unknown) draft.prUnknown.add(key);
  else draft.prUnknown.delete(key);
  if (pr.kind === "malformed") draft.malformed.add(key);
  else if (pr.kind === "ok") {
    const old = previous.prs.get(key);
    draft.prs.set(key, old && samePr(old, pr.pr) ? old : pr.pr);
  }
  draft.git.delete(key);
  draft.gitMalformed.delete(key);
  if (git.kind === "malformed") draft.gitMalformed.add(key);
  else {
    const old = previous.git.get(key);
    draft.git.set(key, old && sameGit(old, git.git) ? old : git.git);
  }
}

/** A host's state from a full list. Entries equal to `previous` keep their identity. */
export function snapshotHost(
  serverId: string,
  descriptors: readonly unknown[],
  previous: HostPrs = EMPTY_HOST,
): HostPrs {
  const draft = draftOf(EMPTY_HOST);
  for (const descriptor of descriptors) put(draft, entry(serverId, descriptor), previous);
  return draft;
}

function unchanged(host: HostPrs, { key, pr, unknown, git }: Entry): boolean {
  if (host.prUnknown.has(key) !== unknown) return false;
  const oldPr = host.prs.get(key);
  const prBroken = host.malformed.has(key);
  const samePrFamily =
    pr.kind === "ok"
      ? oldPr !== undefined && !prBroken && samePr(oldPr, pr.pr)
      : pr.kind === "none"
        ? oldPr === undefined && !prBroken
        : prBroken;
  if (!samePrFamily) return false;
  const oldGit = host.git.get(key);
  if (git.kind === "malformed") return host.gitMalformed.has(key);
  return oldGit !== undefined && !host.gitMalformed.has(key) && sameGit(oldGit, git.git);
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
    const parsed = entry(serverId, descriptor);
    keys.push(parsed.key);
    if (skip.has(parsed.key) || unchanged(draft ?? host, parsed)) continue;
    draft ??= draftOf(host);
    put(draft, parsed, host);
  }
  return { host: draft ? settle(draft, host) : host, keys };
}

function sameEntries<V>(left: ReadonlyMap<string, V>, right: ReadonlyMap<string, V>): boolean {
  if (left.size !== right.size) return false;
  for (const [key, value] of left) if (right.get(key) !== value) return false;
  return true;
}

function sameKeys(left: ReadonlySet<string>, right: ReadonlySet<string>): boolean {
  return left.size === right.size && [...left].every((key) => right.has(key));
}

/** The draft with each family's collections of `host` kept where they didn't change. */
function settle(draft: Draft, host: HostPrs): HostPrs {
  const prsSame = sameEntries(draft.prs, host.prs) && sameKeys(draft.malformed, host.malformed);
  const unknownSame = sameKeys(draft.prUnknown, host.prUnknown);
  const gitSame =
    sameEntries(draft.git, host.git) && sameKeys(draft.gitMalformed, host.gitMalformed);
  return {
    prs: prsSame ? host.prs : draft.prs,
    malformed: prsSame ? host.malformed : draft.malformed,
    prUnknown: unknownSame ? host.prUnknown : draft.prUnknown,
    git: gitSame ? host.git : draft.git,
    gitMalformed: gitSame ? host.gitMalformed : draft.gitMalformed,
  };
}

function hasKey(host: HostPrs, key: string): boolean {
  return (
    host.prs.has(key) || host.malformed.has(key) || host.git.has(key) || host.gitMalformed.has(key)
  );
}

/** The raw workspace feed of the workspace's host lists it. */
export function feedLists(store: Pick<PrFeedStore, "host">, workspaceKey: string): boolean {
  const hostId = parsePlacementKey(workspaceKey)?.hostId;
  return hostId !== undefined && hasKey(store.host(hostId), workspaceKey);
}

/** The workspace's PR fields mean something: its descriptor isn't one `prUnknownIn` rejects. */
export function prKnown(store: Pick<PrFeedStore, "host">, workspaceKey: string): boolean {
  const hostId = parsePlacementKey(workspaceKey)?.hostId;
  return hostId !== undefined && !store.host(hostId).prUnknown.has(workspaceKey);
}

/** The hosts among `hostIds` whose feed has loaded, as one string a memo can depend on. */
export function loadedSignature(store: Pick<PrFeedStore, "loaded">, hostIds: readonly string[]): string {
  return hostIds
    .filter((hostId) => store.loaded(hostId))
    .sort()
    .join("\n");
}

/** Drops every workspace whose key isn't in `keep`. Returns `host` itself when none is dropped. */
export function pruneHost(host: HostPrs, keep: ReadonlySet<string>): HostPrs {
  const gone = (key: string) => !keep.has(key);
  const keys = [...host.prs.keys(), ...host.malformed, ...host.git.keys(), ...host.gitMalformed];
  if (!keys.some(gone)) return host;
  return {
    prs: new Map([...host.prs].filter(([key]) => keep.has(key))),
    malformed: new Set([...host.malformed].filter((key) => keep.has(key))),
    prUnknown: new Set([...host.prUnknown].filter((key) => keep.has(key))),
    git: new Map([...host.git].filter(([key]) => keep.has(key))),
    gitMalformed: new Set([...host.gitMalformed].filter((key) => keep.has(key))),
  };
}

export function removeFromHost(host: HostPrs, serverId: string, id: string): HostPrs {
  const key = workspaceKey(serverId, id);
  if (!hasKey(host, key)) return host;
  const draft = draftOf(host);
  draft.prs.delete(key);
  draft.malformed.delete(key);
  draft.prUnknown.delete(key);
  draft.git.delete(key);
  draft.gitMalformed.delete(key);
  return draft;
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

/** A workspace-feed error as the queue modes tell them apart. */
export type WorkspaceFeedError = "prSchema" | "gitSchema" | "connection";

export const QUEUE_FEED_MESSAGES: Record<WorkspaceFeedError, string> = {
  prSchema:
    "PR and CI status unavailable: Paseo’s workspace data changed. The rest of this view still works.",
  gitSchema:
    "Git and script status unavailable: Paseo’s workspace data changed. Archive suggestions are off.",
  connection:
    "PR, git and script status unavailable: lost the connection to Paseo’s workspace data. The rest of this view still works.",
};

/** Folders, Focus and All open: PR schema, then connection; they ignore the git family. */
export const VIEW_BAR_ORDER: readonly WorkspaceFeedError[] = ["prSchema", "connection"];

/** Which error each queue mode's bar shows first. Schema wins over connection. */
export const QUEUE_BAR_ORDER: Record<QueueMode, readonly WorkspaceFeedError[]> = {
  inbox: ["prSchema", "connection"],
  ship: ["prSchema", "gitSchema", "connection"],
  runs: ["prSchema", "gitSchema", "connection"],
  catchup: ["prSchema", "connection"],
  cleanup: ["gitSchema", "prSchema", "connection"],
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
 * Every online host's PRs and git state plus each family's error, outside React so each row can
 * select its own entry. While a family is in error every row reads null for it, on healthy hosts
 * too, so the state stays legible; search gets no PR numbers while the PR family is in error.
 */
export interface PrFeedStore {
  subscribe(listener: () => void): () => void;
  /**
   * Called when a PR, the PR family's error or a dismissal changes, not on git-only changes:
   * for `pr`, `prs`, `searchText`, `status` and `bar` readers.
   */
  subscribePr(listener: () => void): () => void;
  /** The workspace's PR by ref key; null for every workspace while the PR family is in error. */
  pr(workspaceKey: string): PrInfo | null;
  /** Git and scripts by ref key; null for every workspace while the git family is in error. */
  git(workspaceKey: string): GitInfo | null;
  /** Every PR by ref key; empty while the PR family is in error. Same map until one changes. */
  prs(): ReadonlyMap<string, PrInfo>;
  /** Every workspace's git state; empty while the git family is in error. */
  gits(): ReadonlyMap<string, GitInfo>;
  /** Which families rows can read. Same object until one flips. */
  health(): FeedHealth;
  /** Workspace ref key → `#N` for search; empty while the PR family is in error. */
  searchText(): ReadonlyMap<string, string>;
  /** The PR family's error, as Folders, Focus and All open see the feed. */
  status(): FeedStatus;
  /** The error the Folders, Focus and All open bar shows, or null when healthy or dismissed. */
  bar(): FeedErrorKind | null;
  /** The first error in `order` that's active and not dismissed, or null when there is none. */
  barFor(order: readonly WorkspaceFeedError[]): WorkspaceFeedError | null;
  /**
   * Hides the bar `order` shows until its error changes or a recovery is followed by a new
   * failure. A connection error hides for every mode.
   */
  dismiss(order?: readonly WorkspaceFeedError[]): void;
  /**
   * The host's feed has had a full load (every page) since its last subscribe; false while it
   * fails or is offline.
   */
  loaded(serverId: string): boolean;
  setLoaded(serverId: string, loaded: boolean): void;
  host(serverId: string): HostPrs;
  setHost(serverId: string, host: HostPrs): void;
  setFailing(serverId: string, failing: boolean): void;
  /** Forgets a host that went offline: it contributes nothing and is not an error. */
  dropHost(serverId: string): void;
  /** The feed threw while rendering. */
  crash(): void;
}

export interface FeedHealth {
  pr: boolean;
  git: boolean;
}

const NO_TEXT: ReadonlyMap<string, string> = new Map();
const NO_PRS: ReadonlyMap<string, PrInfo> = new Map();
const NO_GIT: ReadonlyMap<string, GitInfo> = new Map();
const HEALTH: Record<string, FeedHealth> = {
  "true,true": { pr: true, git: true },
  "true,false": { pr: true, git: false },
  "false,true": { pr: false, git: true },
  "false,false": { pr: false, git: false },
};

function sameText(text: ReadonlyMap<string, string>, prs: ReadonlyMap<string, PrInfo>): boolean {
  if (text.size !== prs.size) return false;
  for (const [key, pr] of prs) if (text.get(key) !== prSearchText(pr)) return false;
  return true;
}

type Family = "pr" | "git";

export function createPrFeedStore(): PrFeedStore {
  const hosts = new Map<string, HostPrs>();
  const failing = new Set<string>();
  const loadedHosts = new Set<string>();
  const listeners = new Set<() => void>();
  let crashed = false;
  let merged = new Map<string, PrInfo>();
  let mergedGit = new Map<string, GitInfo>();
  // Kept while the PR numbers stay the same, so CI ticks don't re-run a search.
  let text: ReadonlyMap<string, string> = NO_TEXT;
  let textStale = false;
  const status: Record<Family, FeedStatus> = {
    pr: { error: null, episode: 0, last: null },
    git: { error: null, episode: 0, last: null },
  };
  const dismissed: Record<Family, number | null> = { pr: null, git: null };

  const prListeners = new Set<() => void>();
  /** Each host's PR map as `merged` was built from, to tell a git-only change apart. */
  let mergedFrom = new Map<string, ReadonlyMap<string, PrInfo>>();

  const notify = (prs: boolean) => {
    for (const listener of [...listeners]) listener();
    if (prs) for (const listener of [...prListeners]) listener();
  };
  const changed = (hostsChanged: boolean, recovery = true) => {
    let prsChanged = false;
    if (hostsChanged) {
      prsChanged =
        mergedFrom.size !== hosts.size ||
        [...hosts].some(([serverId, host]) => mergedFrom.get(serverId) !== host.prs);
      if (prsChanged) {
        merged = new Map();
        mergedFrom = new Map();
        for (const [serverId, host] of hosts) {
          for (const [key, pr] of host.prs) merged.set(key, pr);
          mergedFrom.set(serverId, host.prs);
        }
        textStale = true;
      }
      mergedGit = new Map();
      for (const host of hosts.values()) for (const [key, git] of host.git) mergedGit.set(key, git);
    }
    const down = crashed || failing.size > 0;
    const values = [...hosts.values()];
    const next = {
      pr: nextFeedStatus(
        status.pr,
        feedError({ malformed: values.some((host) => host.malformed.size > 0), failing: down }),
        recovery,
      ),
      git: nextFeedStatus(
        status.git,
        feedError({ malformed: values.some((host) => host.gitMalformed.size > 0), failing: down }),
        recovery,
      ),
    };
    if (!hostsChanged && next.pr === status.pr && next.git === status.git) return;
    const prStatusChanged = next.pr !== status.pr;
    status.pr = next.pr;
    status.git = next.git;
    notify(prsChanged || prStatusChanged);
  };

  /** The families in a connection error; an order without the git family ignores it. */
  const connection = (git: boolean): Family[] =>
    (git ? (["pr", "git"] as const) : (["pr"] as const)).filter(
      (family) => status[family].error === "connection",
    );
  /** The families an active error of `kind` stands for, or null when it isn't active. */
  const families = (kind: WorkspaceFeedError, git: boolean): Family[] | null => {
    if (kind === "prSchema") return status.pr.error === "schema" ? ["pr"] : null;
    if (kind === "gitSchema") return status.git.error === "schema" ? ["git"] : null;
    const down = connection(git);
    return down.length > 0 ? down : null;
  };
  /** The first active error in `order` that isn't dismissed. */
  const barFor = (order: readonly WorkspaceFeedError[]): WorkspaceFeedError | null => {
    const git = order.includes("gitSchema");
    for (const kind of order) {
      const found = families(kind, git);
      if (found && !found.every((family) => dismissed[family] === status[family].episode))
        return kind;
    }
    return null;
  };

  return {
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    subscribePr(listener) {
      prListeners.add(listener);
      return () => {
        prListeners.delete(listener);
      };
    },
    pr: (workspaceKey) => (status.pr.error ? null : (merged.get(workspaceKey) ?? null)),
    git: (workspaceKey) => (status.git.error ? null : (mergedGit.get(workspaceKey) ?? null)),
    prs: () => (status.pr.error ? NO_PRS : merged),
    gits: () => (status.git.error ? NO_GIT : mergedGit),
    health: () => HEALTH[`${status.pr.error === null},${status.git.error === null}`] as FeedHealth,
    searchText() {
      if (status.pr.error) return NO_TEXT;
      if (textStale && !sameText(text, merged))
        text = new Map([...merged].map(([key, pr]) => [key, prSearchText(pr)]));
      textStale = false;
      return text;
    },
    status: () => status.pr,
    bar() {
      const kind = barFor(VIEW_BAR_ORDER);
      return kind === null ? null : kind === "prSchema" ? "schema" : "connection";
    },
    barFor,
    dismiss(order = VIEW_BAR_ORDER) {
      const kind = barFor(order);
      if (kind === null) return;
      // A connection error is one for every family, so it hides for every mode.
      const hide = kind === "connection" ? connection(true) : (families(kind, true) ?? []);
      for (const family of hide) dismissed[family] = status[family].episode;
      notify(true);
    },
    loaded: (serverId) => loadedHosts.has(serverId) && !failing.has(serverId),
    setLoaded(serverId, value) {
      if (loadedHosts.has(serverId) === value) return;
      if (value) loadedHosts.add(serverId);
      else loadedHosts.delete(serverId);
      notify(false);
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
      loadedHosts.delete(serverId);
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
