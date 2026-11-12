import { describe, expect, it } from "vitest";
import {
  decodeAgent,
  decodeWorkspace,
  encodeAgent,
  encodeWorkspace,
} from "../shared/entities";

const ref = (id: string) => ({ key: JSON.stringify(["mac", id]) });

describe("workspace encoding", () => {
  it("round-trips the fields the tree reads", () => {
    const snapshot = {
      ref: ref("w1"),
      project: ref("p1"),
      name: "feat-x",
      title: "Feature X",
      branch: "feat/x",
      pinnedAt: "2026-11-12T00:00:00.000Z",
      indicator: "needs_input" as const,
      indicatorLabel: "Needs input",
      parentAgent: ref("a1"),
      archivingAt: null,
    };
    expect(decodeWorkspace(snapshot.ref.key, encodeWorkspace(snapshot))).toEqual({
      key: ref("w1").key,
      projectKey: ref("p1").key,
      name: "feat-x",
      title: "Feature X",
      branch: "feat/x",
      pinnedAt: "2026-11-12T00:00:00.000Z",
      indicator: "needs_input",
      indicatorLabel: "Needs input",
      parentAgentKey: ref("a1").key,
      archiving: false,
    });
  });

  it("keeps nulls and marks archiving workspaces", () => {
    const snapshot = {
      ref: ref("w2"),
      project: ref("p1"),
      name: "main",
      title: null,
      branch: null,
      pinnedAt: null,
      indicator: "done" as const,
      indicatorLabel: null,
      parentAgent: null,
      archivingAt: "2026-11-12T00:00:00.000Z",
    };
    expect(decodeWorkspace(snapshot.ref.key, encodeWorkspace(snapshot))).toMatchObject({
      title: null,
      branch: null,
      pinnedAt: null,
      indicatorLabel: null,
      parentAgentKey: null,
      archiving: true,
    });
  });

  it("encodes equal snapshots to equal strings so unchanged groups keep identity", () => {
    const make = () => ({
      ref: ref("w3"),
      project: ref("p1"),
      name: "n",
      title: null,
      branch: "b",
      pinnedAt: null,
      indicator: "running" as const,
      indicatorLabel: "Running",
      parentAgent: null,
      archivingAt: null,
    });
    expect(encodeWorkspace(make())).toBe(encodeWorkspace(make()));
  });
});

describe("agent encoding", () => {
  it("round-trips the agent's workspace", () => {
    expect(decodeAgent(ref("a1").key, encodeAgent({ workspace: ref("w1") }))).toEqual({
      key: ref("a1").key,
      workspaceKey: ref("w1").key,
    });
  });
});
