import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useToast } from "@getpaseo/plugin/client/react-native";
import { useCallback } from "react";
import { layoutRpc, layoutSettings } from "../shared/layout";
import type { LayoutOp } from "../shared/ops";
import { runOp } from "../shared/run-op";

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function useLayout(liveProjectKeys: ReadonlySet<string>) {
  const settings = useSettings(layoutSettings);
  const read = useRpc(layoutRpc.read);
  const write = useRpc(layoutRpc.write);
  const toast = useToast();
  const { reload } = settings;

  const run = useCallback(
    async (op: LayoutOp): Promise<boolean> => {
      try {
        const result = await runOp(
          { read: () => read({}), write: (input) => write(input), liveProjectKeys },
          op,
        );
        if (!result.ok) {
          toast.error(result.error);
          return false;
        }
        await reload();
        return true;
      } catch (error) {
        toast.error(message(error));
        return false;
      }
    },
    [read, write, liveProjectKeys, toast, reload],
  );

  return { settings, run };
}
