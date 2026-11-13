import { z } from "zod";
import { parsePlacementKey } from "./placement";

// Git and script status from Paseo's raw workspace descriptor (`gitRuntime`, `scripts`), outside
// the sidebar-view contract like the PR field. Unknown values read as unknown, never as clean.

export interface GitRuntime {
  /** Null when the descriptor doesn't say. */
  dirty: boolean | null;
  /** Commits not on the branch's upstream; null without an upstream or when unknown. */
  ahead: number | null;
  /** Commits ahead of the base branch (`aheadBehind.ahead`); null when unknown. */
  aheadOfBase: number | null;
  /** `currentBranch`; null on a detached HEAD or when the descriptor doesn't say. */
  branch: string | null;
}

export interface ScriptInfo {
  name: string;
  running: boolean;
  terminalId: string | null;
}

export interface GitInfo {
  /** Null when the descriptor has no git runtime. */
  runtime: GitRuntime | null;
  scripts: readonly ScriptInfo[];
}

export type GitParse = { kind: "ok"; git: GitInfo } | { kind: "malformed"; reason: string };

const runtimeSchema = z
  .object({
    currentBranch: z.unknown().optional(),
    isDirty: z.unknown().optional(),
    aheadOfOrigin: z.unknown().optional(),
    aheadBehind: z.unknown().optional(),
  })
  .nullish();
const scriptsSchema = z
  .array(
    z.object({
      scriptName: z.string(),
      lifecycle: z.unknown().optional(),
      terminalId: z.unknown().optional(),
    }),
  )
  .nullish();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function issue(field: string, error: z.ZodError): string {
  const first = error.issues[0];
  return `${[field, ...(first?.path ?? [])].join(".")}: ${first?.message ?? "invalid"}`;
}

export function parseGit(descriptor: unknown): GitParse {
  if (!isRecord(descriptor)) return { kind: "malformed", reason: "workspace is not an object" };
  const runtime = runtimeSchema.safeParse(descriptor.gitRuntime);
  if (!runtime.success) return { kind: "malformed", reason: issue("gitRuntime", runtime.error) };
  const scripts = scriptsSchema.safeParse(descriptor.scripts);
  if (!scripts.success) return { kind: "malformed", reason: issue("scripts", scripts.error) };
  const raw = runtime.data;
  return {
    kind: "ok",
    git: {
      runtime: raw
        ? {
            dirty: typeof raw.isDirty === "boolean" ? raw.isDirty : null,
            ahead: typeof raw.aheadOfOrigin === "number" ? raw.aheadOfOrigin : null,
            aheadOfBase:
              isRecord(raw.aheadBehind) && typeof raw.aheadBehind.ahead === "number"
                ? raw.aheadBehind.ahead
                : null,
            branch: typeof raw.currentBranch === "string" ? raw.currentBranch : null,
          }
        : null,
      scripts: (scripts.data ?? []).map((script) => ({
        name: script.scriptName,
        running: script.lifecycle === "running",
        terminalId: typeof script.terminalId === "string" ? script.terminalId : null,
      })),
    },
  };
}

export function sameGit(left: GitInfo, right: GitInfo): boolean {
  const a = left.runtime;
  const b = right.runtime;
  if (a === null || b === null) {
    if (a !== b) return false;
  } else if (
    a.dirty !== b.dirty ||
    a.ahead !== b.ahead ||
    a.aheadOfBase !== b.aheadOfBase ||
    a.branch !== b.branch
  )
    return false;
  return (
    left.scripts.length === right.scripts.length &&
    left.scripts.every((script, index) => {
      const other = right.scripts[index];
      return (
        other !== undefined &&
        script.name === other.name &&
        script.running === other.running &&
        script.terminalId === other.terminalId
      );
    })
  );
}

export interface Unpushed {
  /** "uncommitted changes", "<N> commits not pushed". */
  reasons: string[];
  /** The descriptor doesn't say enough to rule out more; never read as "nothing unpushed". */
  unknown: boolean;
}

/**
 * Work a branch would lose or a PR would carry. Commits count against the upstream; without one
 * (never pushed, or gone) against the base branch, which catches a branch that was never pushed.
 */
export function unpushed(git: GitInfo | null): Unpushed {
  const runtime = git?.runtime ?? null;
  if (runtime === null) return { reasons: [], unknown: true };
  const reasons: string[] = [];
  if (runtime.dirty === true) reasons.push("uncommitted changes");
  const ahead = runtime.ahead ?? runtime.aheadOfBase;
  if (ahead !== null && ahead > 0)
    reasons.push(`${ahead} commit${ahead === 1 ? "" : "s"} not pushed`);
  return { reasons, unknown: runtime.dirty === null || ahead === null };
}

export const UNKNOWN_REASON = "git status unknown";

export interface ArchiveRisk {
  /** What archiving would lose, unknown status last; empty when nothing. */
  reasons: string[];
  /**
   * A merged PR with a clean tree and its upstream gone. The descriptor has no head SHA, so no
   * commit made after the merge can be ruled out.
   */
  branchDeleted: boolean;
}

/**
 * What archiving a workspace risks. With a merged PR and no upstream, commits ahead of the base
 * say nothing (a squash merge leaves them), so only the tree counts and the row is branch
 * deleted when it's clean and on the PR's own branch. A detached HEAD, or a branch that isn't
 * the PR's (one that never tracked an upstream), is unknown. Unknown status is a reason, never
 * "nothing".
 */
export function archiveRisk(
  pr: { state: string; headRef: string | null } | null,
  git: GitInfo | null,
): ArchiveRisk {
  const runtime = git?.runtime ?? null;
  if (runtime === null) return { reasons: [UNKNOWN_REASON], branchDeleted: false };
  if (pr?.state === "merged" && runtime.ahead === null) {
    const prBranch = runtime.branch !== null && runtime.branch === pr.headRef;
    if (runtime.dirty === false && prBranch) return { reasons: [], branchDeleted: true };
    const reasons: string[] = [];
    if (runtime.dirty === true) reasons.push("uncommitted changes");
    if (runtime.dirty === null || !prBranch) reasons.push(UNKNOWN_REASON);
    return { reasons, branchDeleted: false };
  }
  const work = unpushed(git);
  return {
    reasons: work.unknown ? [...work.reasons, UNKNOWN_REASON] : work.reasons,
    branchDeleted: false,
  };
}

// ------------------------------------------------------------------ confirm-time re-check

/** What an archive re-checks against at confirm: the feed as it is now. */
export interface ArchiveData {
  prs: ReadonlyMap<string, { state: string; headRef: string | null }>;
  gits: ReadonlyMap<string, GitInfo>;
  health: { pr: boolean; git: boolean };
  /** The host's feed has had a full load since its last subscribe and isn't failing. */
  loaded(hostId: string): boolean;
}

/** The workspace's host has fully loaded and both families are healthy. */
export function feedReady(workspaceKey: string, data: ArchiveData): boolean {
  const hostId = parsePlacementKey(workspaceKey)?.hostId;
  return hostId !== undefined && data.loaded(hostId) && data.health.pr && data.health.git;
}

/** What an archive confirmation shows; a row that doesn't know reads as git status unknown. */
export function shownRisk(risk: ArchiveRisk | null): ArchiveRisk {
  return risk ?? { reasons: [UNKNOWN_REASON], branchDeleted: false };
}

/**
 * Whether an archive can go ahead at confirm: the feed is ready, and the risk on current data
 * is no more than the dialog showed, with branch deleted unchanged.
 */
export function archiveStillOk(workspaceKey: string, shown: ArchiveRisk, data: ArchiveData): boolean {
  if (!feedReady(workspaceKey, data)) return false;
  const now = archiveRisk(data.prs.get(workspaceKey) ?? null, data.gits.get(workspaceKey) ?? null);
  return (
    now.branchDeleted === shown.branchDeleted &&
    now.reasons.every((reason) => shown.reasons.includes(reason))
  );
}
