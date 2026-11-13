import { z } from "zod";

// Git and script status from Paseo's raw workspace descriptor (`gitRuntime`, `scripts`), outside
// the sidebar-view contract like the PR field. Unknown values read as unknown, never as clean.

export interface GitRuntime {
  /** Null when the descriptor doesn't say. */
  dirty: boolean | null;
  /** Commits not on the remote; null when the descriptor doesn't say. */
  ahead: number | null;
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
  .object({ isDirty: z.unknown().optional(), aheadOfOrigin: z.unknown().optional() })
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
  } else if (a.dirty !== b.dirty || a.ahead !== b.ahead) return false;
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

/**
 * Why archiving would lose work: uncommitted changes, unpushed commits, or a git status the
 * descriptor doesn't give. Empty only for a tree known to be clean and pushed.
 */
export function workReasons(runtime: GitRuntime | null): string[] {
  if (runtime === null) return ["git status unknown"];
  const reasons: string[] = [];
  if (runtime.dirty === true) reasons.push("uncommitted changes");
  if (runtime.ahead !== null && runtime.ahead > 0)
    reasons.push(`${runtime.ahead} commit${runtime.ahead === 1 ? "" : "s"} not pushed`);
  if (runtime.dirty === null || runtime.ahead === null) reasons.push("git status unknown");
  return reasons;
}
