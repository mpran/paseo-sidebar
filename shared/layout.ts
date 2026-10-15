import { defineSettings, settingsRpc } from "@getpaseo/plugin";
import { z } from "zod";

export const FOLDER_NAME_MAX = 80;

const folderSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(1, "Enter a folder name").max(FOLDER_NAME_MAX),
  parentId: z.string().nullable(),
});

const layoutShape = z.object({
  folders: z.array(folderSchema).default([]),
  placements: z.record(z.string(), z.string()).default({}),
});

export type Folder = z.output<typeof folderSchema>;
export type Layout = z.output<typeof layoutShape>;

export const EMPTY_LAYOUT: Layout = { folders: [], placements: {} };

export function validateLayout(layout: Layout): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const folder of layout.folders) {
    if (ids.has(folder.id)) issues.push(`Duplicate folder id ${folder.id}`);
    ids.add(folder.id);
  }
  for (const folder of layout.folders) {
    if (folder.parentId !== null && !ids.has(folder.parentId))
      issues.push(`Folder ${folder.id} has a missing parent ${folder.parentId}`);
  }
  for (const [projectId, folderId] of Object.entries(layout.placements)) {
    if (!ids.has(folderId))
      issues.push(`Project ${projectId} is placed in a missing folder ${folderId}`);
  }
  const parentOf = new Map(layout.folders.map((folder) => [folder.id, folder.parentId]));
  for (const folder of layout.folders) {
    const seen = new Set<string>();
    let current: string | null = folder.id;
    while (current !== null) {
      if (seen.has(current)) {
        issues.push(`Folder ${folder.id} is inside its own subfolder`);
        break;
      }
      seen.add(current);
      current = parentOf.get(current) ?? null;
    }
  }
  return issues;
}

export const layoutSchema = layoutShape.superRefine((layout, ctx) => {
  for (const message of validateLayout(layout)) ctx.addIssue({ code: "custom", message });
});

export const layoutSettings = defineSettings({
  id: "layout",
  scope: "host",
  version: 1,
  schema: layoutSchema,
});

export const layoutRpc = settingsRpc(layoutSettings.id);
