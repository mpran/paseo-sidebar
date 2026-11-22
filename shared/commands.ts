/** What a Command Center item asks the folders view to do. */
export type ViewCommand =
  | { type: "showInFolders"; workspaceKey: string }
  | { type: "moveProject"; projectKey: string };

export interface CommandBus {
  send(command: ViewCommand): void;
  /** The latest listener gets each command; one sent while none listens waits for the next. */
  listen(handler: (command: ViewCommand) => void): () => void;
  /** Forgets a held command, for the plugin's cleanup. */
  clear(): void;
}

/**
 * How long a command waits for the view to mount: opening the sidebar right after the Command
 * Center, as on a phone. Later, the view would act on a command the user has forgotten.
 */
export const COMMAND_HOLD_MS = 15_000;

/**
 * Command Center items register at plugin setup, outside the view. They reach the view through
 * this bus. A command sent while the sidebar isn't showing the view runs if it mounts soon after.
 */
export function createCommandBus(
  options: { now?: () => number; holdMs?: number } = {},
): CommandBus {
  const now = options.now ?? Date.now;
  const holdMs = options.holdMs ?? COMMAND_HOLD_MS;
  const listeners: ((command: ViewCommand) => void)[] = [];
  let held: { command: ViewCommand; at: number } | null = null;
  return {
    send(command) {
      const listener = listeners.at(-1);
      if (listener) listener(command);
      else held = { command, at: now() };
    },
    listen(handler) {
      listeners.push(handler);
      const waiting = held;
      held = null;
      if (waiting && now() - waiting.at <= holdMs) handler(waiting.command);
      return () => {
        const at = listeners.lastIndexOf(handler);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
    clear() {
      held = null;
    },
  };
}

/** How long the view waits for a command's workspace or project to load before saying so. */
export const COMMAND_WAIT_MS = 10_000;

/** Hosts load one by one, so a command's target may arrive after the view has mounted. */
export function commandStep(input: { found: boolean; waitedMs: number }): "run" | "wait" | "give up" {
  if (input.found) return "run";
  return input.waitedMs >= COMMAND_WAIT_MS ? "give up" : "wait";
}
