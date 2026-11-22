import { describe, expect, it } from "vitest";
import { labelChoices, labelKey, newLabel, unsettled, withPending } from "../shared/labels";

describe("labelKey", () => {
  it("matches names the way Paseo does: case and runs of spaces don't count", () => {
    expect(labelKey("  Client   Work ")).toBe("client work");
  });
});

describe("labelChoices", () => {
  it("lists every label on the host A–Z and checks the workspace's own", () => {
    expect(
      labelChoices({
        assigned: ["urgent"],
        onHost: [["urgent", "Client"], ["backend"], []],
      }),
    ).toEqual([
      { name: "backend", assigned: false },
      { name: "Client", assigned: false },
      { name: "urgent", assigned: true },
    ]);
  });

  it("lists a label once when workspaces spell it differently, in the workspace's spelling", () => {
    expect(labelChoices({ assigned: ["Urgent"], onHost: [["URGENT"], ["urgent"]] })).toEqual([
      { name: "Urgent", assigned: true },
    ]);
  });

  it("lists the workspace's labels when no other workspace on the host has any", () => {
    expect(labelChoices({ assigned: ["solo"], onHost: [] })).toEqual([
      { name: "solo", assigned: true },
    ]);
  });
});

describe("newLabel", () => {
  const choices = [
    { name: "backend", assigned: false },
    { name: "Urgent", assigned: true },
  ];

  it("ignores a blank name", () => {
    expect(newLabel("   ", choices)).toBeNull();
  });

  it("assigns a new name, tidied as Paseo stores it", () => {
    expect(newLabel("  needs   review ", choices)).toEqual({ name: "needs review", assigned: false });
  });

  it("reuses an existing label's spelling and state", () => {
    expect(newLabel("BACKEND", choices)).toEqual({ name: "backend", assigned: false });
    expect(newLabel("urgent", choices)).toEqual({ name: "Urgent", assigned: true });
  });
});

describe("withPending", () => {
  const live = [
    { name: "backend", assigned: false },
    { name: "Urgent", assigned: true },
  ];

  it("shows each pending change instead of the live state", () => {
    const pending = new Map([[labelKey("backend"), { name: "backend", assigned: true }]]);
    expect(withPending(live, pending)).toEqual([
      { name: "backend", assigned: true, pending: true },
      { name: "Urgent", assigned: true, pending: false },
    ]);
  });

  it("adds a new label being assigned, in A–Z order", () => {
    const pending = new Map([[labelKey("Client"), { name: "Client", assigned: true }]]);
    expect(withPending(live, pending).map((choice) => choice.name)).toEqual([
      "backend",
      "Client",
      "Urgent",
    ]);
  });
});

describe("unsettled", () => {
  it("drops pending changes the live labels now show", () => {
    const pending = new Map([
      [labelKey("backend"), { name: "backend", assigned: true }],
      [labelKey("urgent"), { name: "Urgent", assigned: false }],
    ]);
    const next = unsettled(pending, ["backend", "Urgent"]);
    expect([...next.keys()]).toEqual([labelKey("urgent")]);
  });

  it("returns the same map when nothing settled", () => {
    const pending = new Map([[labelKey("backend"), { name: "backend", assigned: true }]]);
    expect(unsettled(pending, [])).toBe(pending);
  });
});
