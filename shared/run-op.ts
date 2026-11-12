import { type Layout, layoutSchema } from "./layout";
import { type LayoutOp, applyOp } from "./ops";

export type LayoutReadResult =
  | { status: "ready"; revision: string; values: unknown }
  | { status: "invalid"; revision: string; error: string };

export type LayoutWriteResult =
  | { status: "saved"; revision: string; values: unknown }
  | { status: "conflict"; error: string }
  | { status: "invalid"; error: string };

export interface RunOpDeps {
  read(): Promise<LayoutReadResult>;
  write(input: { revision: string; values: Layout }): Promise<LayoutWriteResult>;
  liveProjectKeys: ReadonlySet<string>;
}

/** `before` is the layout the saved change was applied to; restoring it undoes the op. */
export type RunOpResult = { ok: true; before: Layout; after: Layout } | { ok: false; error: string };

export const MAX_ATTEMPTS = 3;
export const GAVE_UP = "The layout kept changing on another client. Try again.";

export async function runOp(
  deps: RunOpDeps,
  op: LayoutOp,
): Promise<RunOpResult> {
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const current = await deps.read();
    if (current.status === "invalid")
      return { ok: false, error: `Saved folders are invalid: ${current.error}` };
    const parsed = layoutSchema.safeParse(current.values);
    if (!parsed.success)
      return { ok: false, error: `Saved folders are invalid: ${parsed.error.message}` };
    const result = applyOp(parsed.data, op, deps.liveProjectKeys);
    if (!result.ok) return result;
    const written = await deps.write({ revision: current.revision, values: result.layout });
    if (written.status === "saved") return { ok: true, before: parsed.data, after: result.layout };
    if (written.status === "invalid") return { ok: false, error: written.error };
  }
  return { ok: false, error: GAVE_UP };
}
