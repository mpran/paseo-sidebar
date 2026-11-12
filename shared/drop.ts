import type { Layout } from "./layout";
import { descendantIds } from "./ops";

export type DragSubject =
  | { kind: "folder"; id: string }
  | { kind: "project"; key: string; folderId: string | null };

/** ok: the drop moves something; bad: refused (into its own subtree); noop: already there. */
export function dropVerdict(
  layout: Layout,
  subject: DragSubject,
  targetFolderId: string | null,
): "ok" | "bad" | "noop" {
  if (subject.kind === "project") return subject.folderId === targetFolderId ? "noop" : "ok";
  if (
    targetFolderId !== null &&
    (targetFolderId === subject.id || descendantIds(layout, subject.id).has(targetFolderId))
  )
    return "bad";
  const parentId = layout.folders.find((folder) => folder.id === subject.id)?.parentId ?? null;
  return parentId === targetFolderId ? "noop" : "ok";
}
