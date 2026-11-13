import { describe, expect, it } from "vitest";
import {
  archiveAllConfirmation,
  archiveConfirmation,
  archiveConfirmationFor,
  archiveRunConfirmation,
  branchDeletedConfirmation,
  deleteFolderConfirmation,
  killConfirmation,
} from "../shared/confirm";
import { TOP_LEVEL } from "../shared/tree";

const remove = (subfolders: number, projects: number, parentName = "Clients") =>
  deleteFolderConfirmation({ name: "Acme", subfolders, projects, parentName });

describe("deleteFolderConfirmation", () => {
  it("asks about the folder by name, with a danger Delete button", () => {
    expect(remove(0, 0)).toMatchObject({
      title: "Delete folder “Acme”?",
      confirmLabel: "Delete",
    });
  });

  it("counts direct subfolders and projects", () => {
    expect(remove(2, 3).message).toBe("Its 2 subfolders and 3 projects move up to “Clients”.");
  });

  it("uses singulars", () => {
    expect(remove(1, 1).message).toBe("Its 1 subfolder and 1 project move up to “Clients”.");
  });

  it("omits a zero part", () => {
    expect(remove(0, 3).message).toBe("Its 3 projects move up to “Clients”.");
    expect(remove(2, 0).message).toBe("Its 2 subfolders move up to “Clients”.");
  });

  it("agrees the verb with a single item", () => {
    expect(remove(0, 1).message).toBe("Its 1 project moves up to “Clients”.");
    expect(remove(1, 0).message).toBe("Its 1 subfolder moves up to “Clients”.");
  });

  it("says the folder is empty when both counts are zero", () => {
    expect(remove(0, 0).message).toBe("It's empty.");
  });

  it("names the top level when the folder has no parent", () => {
    expect(remove(1, 2, TOP_LEVEL).message).toBe(
      "Its 1 subfolder and 2 projects move up to the top level.",
    );
  });
});

describe("archiveConfirmation", () => {
  it("asks about the workspace by display name, with a danger Archive button", () => {
    expect(archiveConfirmation("Fix login")).toEqual({
      title: "Archive “Fix login”?",
      message: "Its agents and terminals stop. This can't be undone from here.",
      confirmLabel: "Archive",
    });
  });

  it("names the work it would lose", () => {
    expect(archiveConfirmation("Fix login", ["uncommitted changes"]).message).toBe(
      "It has uncommitted changes. Its agents and terminals stop. This can't be undone from here.",
    );
    expect(
      archiveConfirmation("Fix login", ["uncommitted changes", "2 commits not pushed"]).message,
    ).toBe(
      "It has uncommitted changes and 2 commits not pushed. Its agents and terminals stop. This can't be undone from here.",
    );
    expect(archiveConfirmation("Fix login", []).message).toBe(
      "Its agents and terminals stop. This can't be undone from here.",
    );
  });
});

describe("branchDeletedConfirmation", () => {
  it("says commits after the merge can't be checked", () => {
    expect(branchDeletedConfirmation("Fix login")).toEqual({
      title: "Archive “Fix login”?",
      message:
        "Its PR was merged and the remote branch is gone, so commits made after the merge can't be checked. Its agents and terminals stop. This can't be undone from here.",
      confirmLabel: "Archive",
    });
  });
});

describe("archiveAllConfirmation", () => {
  it("counts the workspaces and lists their names", () => {
    expect(archiveAllConfirmation(["Fix login", "Rates"])).toEqual({
      title: "Archive 2 workspaces?",
      message: "Their agents and terminals stop. This can't be undone from here.",
      confirmLabel: "Archive",
      list: ["Fix login", "Rates"],
    });
  });
});

describe("killConfirmation", () => {
  it("counts the terminals and says the workspace stays", () => {
    expect(killConfirmation(3, "Fix login")).toEqual({
      title: "Kill 3 terminals in “Fix login”?",
      message: "Their running commands stop. The workspace stays.",
      confirmLabel: "Kill",
    });
    expect(killConfirmation(1, "Fix login").title).toBe("Kill 1 terminal in “Fix login”?");
  });
});

describe("archiveConfirmationFor", () => {
  it("picks the confirmation for what archiving risks", () => {
    expect(archiveConfirmationFor("A", { reasons: [], branchDeleted: true })).toEqual(branchDeletedConfirmation("A"));
    expect(archiveConfirmationFor("A", { reasons: ["uncommitted changes"], branchDeleted: false })).toEqual(
      archiveConfirmation("A", ["uncommitted changes"]),
    );
    expect(archiveConfirmationFor("A", null)).toEqual(archiveConfirmation("A"));
  });
});

describe("archiveRunConfirmation", () => {
  const plan = (fields: Partial<Parameters<typeof archiveRunConfirmation>[0]> = {}) =>
    archiveRunConfirmation({
      root: "Rates run",
      rootArchived: true,
      names: ["Rates run", "Worker A", "Worker B"],
      keptWork: [],
      keptPinned: [],
      keptMain: [],
      ...fields,
    });

  it("names the run and counts the workers it archives, R first", () => {
    expect(plan()).toEqual({
      title: "Archive “Rates run” and its 2 workers?",
      message: "Their agents and terminals stop. This can't be undone from here.",
      confirmLabel: "Archive",
      list: ["Rates run", "Worker A", "Worker B"],
    });
    expect(plan({ names: ["Rates run", "Worker A"] }).title).toBe("Archive “Rates run” and its 1 worker?");
  });

  it("names what it keeps back, holds work then pinned then main checkouts, and that they leave the run", () => {
    const leave = "Kept workers leave the run.";
    expect(plan({ keptWork: ["Worker C", "Worker D"] }).note).toBe(`Kept, holds work: Worker C, Worker D. ${leave}`);
    expect(plan({ keptPinned: ["Worker E"] }).note).toBe(`Kept, pinned: Worker E. ${leave}`);
    expect(plan({ keptMain: ["Worker F"] }).note).toBe(`Kept, main checkout: Worker F. ${leave}`);
    expect(plan({ keptWork: ["Worker C"], keptPinned: ["Worker E"], keptMain: ["Worker F"] }).note).toBe(
      `Kept, holds work: Worker C. Kept, pinned: Worker E. Kept, main checkout: Worker F. ${leave}`,
    );
    expect(plan().note).toBeUndefined();
  });

  it("says when the run itself is kept, and archives only workers", () => {
    expect(
      plan({ rootArchived: false, names: ["Worker A", "Worker B"], keptPinned: ["Rates run"] }),
    ).toMatchObject({
      title: "Archive 2 workers of “Rates run”?",
      list: ["Worker A", "Worker B"],
      note: "Kept, pinned: Rates run. Kept workers leave the run.",
    });
  });

  it("asks about the run alone when it has no worker to archive", () => {
    expect(plan({ names: ["Rates run"], keptWork: ["Worker A"] })).toMatchObject({
      title: "Archive “Rates run”?",
      message: "Its agents and terminals stop. This can't be undone from here.",
    });
  });
});
