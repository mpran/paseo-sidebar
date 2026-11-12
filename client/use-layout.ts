import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useCallback } from "react";
import { layoutRpc, layoutSettings } from "../shared/layout";
import type { LayoutOp } from "../shared/ops";
import { type RunOpResult, runOp } from "../shared/run-op";

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The host-scoped folder layout and a conflict-retrying op runner. Never throws. */
export function useLayout(liveProjectKeys: ReadonlySet<string>) {
  const settings = useSettings(layoutSettings);
  const read = useRpc(layoutRpc.read);
  const write = useRpc(layoutRpc.write);
  const { reload } = settings;

  const run = useCallback(
    async (op: LayoutOp): Promise<RunOpResult> => {
      try {
        const result = await runOp(
          { read: () => read({}), write: (input) => write(input), liveProjectKeys },
          op,
        );
        if (result.ok) await reload();
        return result;
      } catch (error) {
        return { ok: false, error: message(error) };
      }
    },
    [read, write, liveProjectKeys, reload],
  );

  return { settings, run };
}
