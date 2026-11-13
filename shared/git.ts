import { z } from "zod";

// Git and script status from Paseo's raw workspace descriptor (`gitRuntime`, `scripts`), outside
// the sidebar-view contract like the PR field. Unknown values read as unknown, never as clean.

export interface GitRuntime {
  /** Null when the descriptor doesn't say. */
  dirty: boolean | null;
  /** Commits not on the branch's upstream; null without an upstream or when the descriptor doesn't say. */
  ahead: number | null;
  /** Commits ahead of the base branch (`aheadBehind.ahead`); null when the descriptor doesn't say. */
  aheadOfBase: number | null;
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
  } else if (a.dirty !== b.dirty || a.ahead !== b.ahead || a.aheadOfBase !== b.aheadOfBase)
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
  if (ahead !== null && ahead > 0) reasons.push(`${ahead} commit${ahead === 1 ? "" : "s"} not pushed`);
  return { reasons, unknown: runtime.dirty === null || ahead === null };
}
