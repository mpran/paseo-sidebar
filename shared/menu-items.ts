export type MenuAction =
  | "newSubfolder"
  | "rename"
  | "move"
  | "pin"
  | "delete"
  | "newWorkspace"
  | "removeFromFolder"
  | "copyBranch"
  | "archive";

export type MenuEntry =
  | {
      type: "item";
      id: MenuAction;
      label: string;
      /** Lucide icon name. */
      icon: string;
      hint?: string;
      danger?: boolean;
    }
  | { type: "separator" };

export type MenuSubject =
  | { kind: "folder"; pinned: boolean; parentName: string }
  | { kind: "project"; placed: boolean }
  | { kind: "workspace"; pinned: boolean; branch: string | null };

const separator: MenuEntry = { type: "separator" };

export function menuFor(subject: MenuSubject): MenuEntry[] {
  switch (subject.kind) {
    case "folder":
      return [
        { type: "item", id: "newSubfolder", label: "New subfolder", icon: "FolderPlus" },
        { type: "item", id: "rename", label: "Rename", icon: "Pencil" },
        { type: "item", id: "move", label: "Move to…", icon: "FolderInput" },
        {
          type: "item",
          id: "pin",
          label: subject.pinned ? "Unpin from top" : "Pin to top",
          icon: subject.pinned ? "PinOff" : "Pin",
        },
        separator,
        {
          type: "item",
          id: "delete",
          label: "Delete folder",
          icon: "Trash2",
          danger: true,
          hint: `Contents move up to ${subject.parentName}`,
        },
      ];
    case "project": {
      const entries: MenuEntry[] = [
        { type: "item", id: "newWorkspace", label: "New workspace", icon: "Plus" },
        { type: "item", id: "move", label: "Move to folder…", icon: "FolderInput" },
      ];
      if (subject.placed)
        entries.push({
          type: "item",
          id: "removeFromFolder",
          label: "Remove from folder",
          icon: "ArrowUpFromLine",
          hint: "Moves to top level",
        });
      return entries;
    }
    case "workspace": {
      const entries: MenuEntry[] = [
        { type: "item", id: "rename", label: "Rename", icon: "Pencil" },
        {
          type: "item",
          id: "pin",
          label: subject.pinned ? "Unpin" : "Pin",
          icon: subject.pinned ? "PinOff" : "Pin",
        },
      ];
      if (subject.branch !== null)
        entries.push({ type: "item", id: "copyBranch", label: "Copy branch name", icon: "Copy" });
      entries.push(separator, { type: "item", id: "archive", label: "Archive", icon: "Archive" });
      return entries;
    }
  }
}

/**
 * Touch menus: ⋯ always visible, long-press opens the menu, menus and pickers open as sheets.
 * On for the compact layout and for every native device, including tablets that aren't compact.
 */
export function touchMenus(compact: boolean, os: string): boolean {
  return compact || os !== "web";
}
