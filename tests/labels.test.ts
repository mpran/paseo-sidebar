import { describe, expect, it } from "vitest";
import {
  failed,
  labelChoices,
  labelKey,
  landed,
  newLabel,
  pendingFor,
  requested,
  unsettled,
  withPending,
} from "../shared/labels";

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

  it("shows each pending change instead of the live state, saving while its call runs", () => {
    const changes = new Map([
      [labelKey("backend"), { name: "backend", assigned: true, inFlight: true }],
      [labelKey("urgent"), { name: "Urgent", assigned: false, inFlight: false }],
    ]);
    expect(withPending(live, changes)).toEqual([
      { name: "backend", assigned: true, pending: true },
      { name: "Urgent", assigned: false, pending: false },
    ]);
  });

  it("adds a new label being assigned, in A–Z order", () => {
    const changes = new Map([[labelKey("Client"), { name: "Client", assigned: true, inFlight: true }]]);
    expect(withPending(live, changes).map((choice) => choice.name)).toEqual([
      "backend",
      "Client",
      "Urgent",
    ]);
  });
});

describe("unsettled", () => {
  it("drops pending changes the live labels now show", () => {
    const changes = new Map([
      [labelKey("backend"), { name: "backend", assigned: true, inFlight: false }],
      [labelKey("urgent"), { name: "Urgent", assigned: false, inFlight: false }],
    ]);
    const next = unsettled(changes, ["backend", "Urgent"]);
    expect([...next.keys()]).toEqual([labelKey("urgent")]);
  });

  it("returns the same map when nothing settled", () => {
    const changes = new Map([[labelKey("backend"), { name: "backend", assigned: true, inFlight: true }]]);
    expect(unsettled(changes, [])).toBe(changes);
  });
});

describe("pending label transitions", () => {
  const backend = { name: "backend", assigned: true };

  it("records a request for the picker's workspace, running", () => {
    const next = requested(pendingFor("w1"), "w1", backend, []);
    expect(next.workspaceKey).toBe("w1");
    expect(next.changes.get(labelKey("backend"))).toEqual({ ...backend, inFlight: true });
  });

  it("drops settled changes when it records a new one", () => {
    const first = requested(pendingFor("w1"), "w1", backend, []);
    const next = requested(first, "w1", { name: "ops", assigned: true }, ["backend"]);
    expect([...next.changes.keys()]).toEqual([labelKey("ops")]);
  });

  it("keeps the change once its call lands, until the live labels show it", () => {
    const next = landed(requested(pendingFor("w1"), "w1", backend, []), "w1", labelKey("backend"));
    expect(next.changes.get(labelKey("backend"))).toEqual({ ...backend, inFlight: false });
  });

  it("forgets a change whose call failed", () => {
    const next = failed(requested(pendingFor("w1"), "w1", backend, []), "w1", labelKey("backend"));
    expect(next.changes.size).toBe(0);
  });

  it("leaves another workspace's changes alone when an older call lands or fails", () => {
    const other = requested(pendingFor("w2"), "w2", backend, []);
    expect(failed(other, "w1", labelKey("backend"))).toBe(other);
    expect(landed(other, "w1", labelKey("backend"))).toBe(other);
  });

  it("starts over when a request comes for a different workspace", () => {
    const other = requested(pendingFor("w2"), "w2", backend, []);
    const next = requested(other, "w1", { name: "ops", assigned: true }, []);
    expect(next.workspaceKey).toBe("w1");
    expect([...next.changes.keys()]).toEqual([labelKey("ops")]);
  });
});
