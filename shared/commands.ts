/** What a Command Center item asks the folders view to do. */
export type ViewCommand =
  | { type: "showInFolders"; workspaceKey: string }
  | { type: "moveProject"; projectKey: string };

export interface CommandBus {
  send(command: ViewCommand): void;
  /** The latest listener gets each command; one sent while none listens waits for the next. */
  listen(handler: (command: ViewCommand) => void): () => void;
}

/**
 * Command Center items register at plugin setup, outside the view. They reach the view through
 * this bus. A command sent while the sidebar isn't showing the view runs when it next mounts.
 */
export function createCommandBus(): CommandBus {
  const listeners: ((command: ViewCommand) => void)[] = [];
  let held: ViewCommand | null = null;
  return {
    send(command) {
      const listener = listeners.at(-1);
      if (listener) listener(command);
      else held = command;
    },
    listen(handler) {
      listeners.push(handler);
      if (held) {
        const command = held;
        held = null;
        handler(command);
      }
      return () => {
        const at = listeners.lastIndexOf(handler);
        if (at >= 0) listeners.splice(at, 1);
      };
    },
  };
}
