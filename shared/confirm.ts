import { TOP_LEVEL } from "./tree";

export interface Confirmation {
  title: string;
  message: string;
  /** Label of the destructive button. */
  confirmLabel: string;
  /** Names shown under the message, e.g. the workspaces Archive all takes. */
  list?: readonly string[];
  /** A paragraph under the list, e.g. what Archive run keeps back. */
  note?: string;
}

const FINAL = "Its agents and terminals stop. This can't be undone from here.";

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
    message: `${work}${FINAL}`,
    confirmLabel: "Archive",
  };
}


/** A merged PR whose remote branch is gone: nothing can show commits made after the merge. */
export function branchDeletedConfirmation(workspaceName: string): Confirmation {
  return {
    title: `Archive ${quoted(workspaceName)}?`,
    message: `Its PR was merged and the remote branch is gone, so commits made after the merge can't be checked. ${FINAL}`,
    confirmLabel: "Archive",
  };
}

/** Archive all: the names are fixed when the dialog opens. */
export function archiveAllConfirmation(names: readonly string[]): Confirmation {
  return {
    title: `Archive ${counted(names.length, "workspace")}?`,
    message: "Their agents and terminals stop. This can't be undone from here.",
    confirmLabel: "Archive",
    list: [...names],
  };
}

/**
 * Archive run. `names` are what it archives, the run first when it goes too, then tree order;
 * kept members are named in a note under them.
 */
export function archiveRunConfirmation(input: {
  root: string;
  rootArchived: boolean;
  names: readonly string[];
  keptWork: readonly string[];
  keptPinned: readonly string[];
  keptMain: readonly string[];
}): Confirmation {
  const workers = input.names.length - (input.rootArchived ? 1 : 0);
  const title = !input.rootArchived
    ? `Archive ${counted(workers, "worker")} of ${quoted(input.root)}?`
    : workers === 0
      ? `Archive ${quoted(input.root)}?`
      : `Archive ${quoted(input.root)} and its ${counted(workers, "worker")}?`;
  const kept: string[] = [];
  if (input.keptWork.length > 0) kept.push(`Kept, holds work: ${input.keptWork.join(", ")}.`);
  if (input.keptPinned.length > 0) kept.push(`Kept, pinned: ${input.keptPinned.join(", ")}.`);
  if (input.keptMain.length > 0) kept.push(`Kept, main checkout: ${input.keptMain.join(", ")}.`);
  if (kept.length > 0) kept.push("Kept workers leave the run.");
  return {
    title,
    message:
      input.names.length === 1
        ? FINAL
        : "Their agents and terminals stop. This can't be undone from here.",
    confirmLabel: "Archive",
    list: [...input.names],
    ...(kept.length > 0 ? { note: kept.join(" ") } : {}),
  };
}

export function killConfirmation(terminals: number, workspaceName: string): Confirmation {
  return {
    title: `Kill ${counted(terminals, "terminal")} in ${quoted(workspaceName)}?`,
    message: "Their running commands stop. The workspace stays.",
    confirmLabel: "Kill",
  };
}

/** The single archive confirmation for what archiving risks; null when the row doesn't know. */
export function archiveConfirmationFor(
  workspaceName: string,
  risk: { reasons: readonly string[]; branchDeleted: boolean } | null,
): Confirmation {
  if (risk?.branchDeleted) return branchDeletedConfirmation(workspaceName);
  return archiveConfirmation(workspaceName, risk?.reasons ?? []);
}
