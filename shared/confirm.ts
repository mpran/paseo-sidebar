import { TOP_LEVEL } from "./tree";

export interface Confirmation {
  title: string;
  message: string;
  /** Label of the destructive button. */
  confirmLabel: string;
}

function quoted(name: string): string {
  return `“${name}”`;
}

function counted(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** Counts are the folder's direct children; `parentName` is TOP_LEVEL for a top-level folder. */
export function deleteFolderConfirmation(input: {
  name: string;
  subfolders: number;
  projects: number;
  parentName: string;
}): Confirmation {
  const parts: string[] = [];
  if (input.subfolders > 0) parts.push(counted(input.subfolders, "subfolder"));
  if (input.projects > 0) parts.push(counted(input.projects, "project"));
  const target = input.parentName === TOP_LEVEL ? "the top level" : quoted(input.parentName);
  const verb = input.subfolders + input.projects === 1 ? "moves" : "move";
  return {
    title: `Delete folder ${quoted(input.name)}?`,
    message:
      parts.length === 0 ? "It's empty." : `Its ${parts.join(" and ")} ${verb} up to ${target}.`,
    confirmLabel: "Delete",
  };
}

/** `reasons`: the work archiving loses, e.g. "uncommitted changes"; none says nothing more. */
export function archiveConfirmation(
  workspaceName: string,
  reasons: readonly string[] = [],
): Confirmation {
  const work = reasons.length > 0 ? `It has ${reasons.join(" and ")}. ` : "";
  return {
    title: `Archive ${quoted(workspaceName)}?`,
    message: `${work}Its agents and terminals stop. This can't be undone from here.`,
    confirmLabel: "Archive",
  };
}
