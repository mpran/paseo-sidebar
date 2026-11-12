import { FOLDER_NAME_MAX, type Layout, validateLayout } from "./layout";
import { normalizePlacements } from "./placement";

export type LayoutOp =
  | { type: "createFolder"; id: string; name: string; parentId: string | null }
  | { type: "renameFolder"; folderId: string; name: string }
  | { type: "moveFolder"; folderId: string; parentId: string | null }
  | { type: "deleteFolder"; folderId: string }
  | { type: "placeProject"; projectKey: string; folderId: string | null }
  | { type: "pinFolder"; folderId: string; pinned: boolean }
  | { type: "restore"; layout: Layout };

export type OpResult = { ok: true; layout: Layout } | { ok: false; error: string };

export const MISSING_FOLDER = "That folder no longer exists";
export const MISSING_PARENT = "The target folder no longer exists";
export const MISSING_PROJECT = "That project is no longer in Paseo";
export const BAD_NAME = `Enter a folder name up to ${FOLDER_NAME_MAX} characters`;
export const INTO_ITSELF = "A folder can't move into itself or its subfolders";

const fail = (error: string): OpResult => ({ ok: false, error });

function cleanName(name: string): string | null {
  const trimmed = name.trim();
  return trimmed.length === 0 || trimmed.length > FOLDER_NAME_MAX ? null : trimmed;
}

export function newFolderId(): string {
  return `f_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export function descendantIds(layout: Layout, folderId: string): Set<string> {
  const result = new Set<string>();
  const queue = [folderId];
  while (queue.length > 0) {
    const current = queue.pop() as string;
    for (const folder of layout.folders) {
      if (folder.parentId === current && !result.has(folder.id)) {
        result.add(folder.id);
        queue.push(folder.id);
      }
    }
  }
  return result;
}

function normalize(layout: Layout, liveProjectKeys: ReadonlySet<string>): Layout {
  return { ...layout, placements: normalizePlacements(layout.placements, liveProjectKeys) };
}

/** Placement keys are project ref keys; resolvable legacy v1 ids are rewritten, nothing is dropped. */
export function applyOp(
  current: Layout,
  op: LayoutOp,
  liveProjectKeys: ReadonlySet<string>,
  now: () => string = () => new Date().toISOString(),
): OpResult {
  const layout = normalize(current, liveProjectKeys);
  const hasFolder = (id: string) => layout.folders.some((folder) => folder.id === id);
  let next: Layout;
  switch (op.type) {
    case "createFolder": {
      const name = cleanName(op.name);
      if (name === null) return fail(BAD_NAME);
      if (hasFolder(op.id)) return fail("That folder already exists");
      if (op.parentId !== null && !hasFolder(op.parentId)) return fail(MISSING_PARENT);
      next = {
        ...layout,
        folders: [...layout.folders, { id: op.id, name, parentId: op.parentId, pinnedAt: null }],
      };
      break;
    }
    case "renameFolder": {
      const name = cleanName(op.name);
      if (name === null) return fail(BAD_NAME);
      if (!hasFolder(op.folderId)) return fail(MISSING_FOLDER);
      next = {
        ...layout,
        folders: layout.folders.map((folder) =>
          folder.id === op.folderId ? { ...folder, name } : folder,
        ),
      };
      break;
    }
    case "moveFolder": {
      if (!hasFolder(op.folderId)) return fail(MISSING_FOLDER);
      if (op.parentId !== null && !hasFolder(op.parentId)) return fail(MISSING_PARENT);
      if (
        op.parentId === op.folderId ||
        (op.parentId !== null && descendantIds(layout, op.folderId).has(op.parentId))
      )
        return fail(INTO_ITSELF);
      next = {
        ...layout,
        folders: layout.folders.map((folder) =>
          folder.id === op.folderId ? { ...folder, parentId: op.parentId } : folder,
        ),
      };
      break;
    }
    case "deleteFolder": {
      const target = layout.folders.find((folder) => folder.id === op.folderId);
      if (!target) return fail(MISSING_FOLDER);
      const placements: Record<string, string> = {};
      for (const [projectId, folderId] of Object.entries(layout.placements)) {
        if (folderId !== target.id) placements[projectId] = folderId;
        else if (target.parentId !== null) placements[projectId] = target.parentId;
      }
      next = {
        folders: layout.folders
          .filter((folder) => folder.id !== target.id)
          .map((folder) =>
            folder.parentId === target.id ? { ...folder, parentId: target.parentId } : folder,
          ),
        placements,
      };
      break;
    }
    case "placeProject": {
      if (!liveProjectKeys.has(op.projectKey)) return fail(MISSING_PROJECT);
      if (op.folderId !== null && !hasFolder(op.folderId)) return fail(MISSING_PARENT);
      const placements = { ...layout.placements };
      if (op.folderId === null) delete placements[op.projectKey];
      else placements[op.projectKey] = op.folderId;
      next = { ...layout, placements };
      break;
    }
    case "pinFolder": {
      if (!hasFolder(op.folderId)) return fail(MISSING_FOLDER);
      next = {
        ...layout,
        folders: layout.folders.map((folder) => {
          if (folder.id !== op.folderId) return folder;
          if (!op.pinned) return { ...folder, pinnedAt: null };
          return { ...folder, pinnedAt: folder.pinnedAt ?? now() };
        }),
      };
      break;
    }
    case "restore": {
      const issues = validateLayout(op.layout);
      if (issues.length > 0) return fail(issues[0] as string);
      next = op.layout;
      break;
    }
  }
  return { ok: true, layout: normalize(next, liveProjectKeys) };
}
