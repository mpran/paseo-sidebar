import { describe, expect, it } from "vitest";
import { COMMAND_WAIT_MS, type ViewCommand, commandStep, createCommandBus } from "../shared/commands";

const show: ViewCommand = { type: "showInFolders", workspaceKey: "w1" };
const move: ViewCommand = { type: "moveProject", projectKey: "p1" };

describe("command bus", () => {
  it("hands a command to the listening view", () => {
    const bus = createCommandBus();
    const got: ViewCommand[] = [];
    bus.listen((command) => got.push(command));
    bus.send(show);
    expect(got).toEqual([show]);
  });

  it("holds a command sent while no view listens, and hands it to the next one", () => {
    const bus = createCommandBus();
    bus.send(show);
    const got: ViewCommand[] = [];
    bus.listen((command) => got.push(command));
    expect(got).toEqual([show]);
  });

  it("holds only the latest command, and hands it over once", () => {
    const bus = createCommandBus();
    bus.send(show);
    bus.send(move);
    const first: ViewCommand[] = [];
    bus.listen((command) => first.push(command))();
    const second: ViewCommand[] = [];
    bus.listen((command) => second.push(command));
    expect(first).toEqual([move]);
    expect(second).toEqual([]);
  });

  it("stops handing commands to a view that stopped listening", () => {
    const bus = createCommandBus();
    const got: ViewCommand[] = [];
    const stop = bus.listen((command) => got.push(command));
    stop();
    bus.send(show);
    expect(got).toEqual([]);
  });

  it("hands commands to the latest view while two listen, then back to the first", () => {
    const bus = createCommandBus();
    const first: ViewCommand[] = [];
    const second: ViewCommand[] = [];
    bus.listen((command) => first.push(command));
    const stop = bus.listen((command) => second.push(command));
    bus.send(show);
    stop();
    bus.send(move);
    expect(second).toEqual([show]);
    expect(first).toEqual([move]);
  });

  it("drops a held command the view didn't take in time", () => {
    let now = 0;
    const bus = createCommandBus({ now: () => now, holdMs: 15_000 });
    bus.send(show);
    now = 15_001;
    const got: ViewCommand[] = [];
    bus.listen((command) => got.push(command));
    expect(got).toEqual([]);
  });

  it("hands over a held command still in time", () => {
    let now = 0;
    const bus = createCommandBus({ now: () => now, holdMs: 15_000 });
    bus.send(show);
    now = 14_000;
    const got: ViewCommand[] = [];
    bus.listen((command) => got.push(command));
    expect(got).toEqual([show]);
  });

  it("forgets a held command when cleared", () => {
    const bus = createCommandBus();
    bus.send(show);
    bus.clear();
    const got: ViewCommand[] = [];
    bus.listen((command) => got.push(command));
    expect(got).toEqual([]);
  });
});

describe("commandStep", () => {
  it("runs once the target is in the tree", () => {
    expect(commandStep({ found: true, waitedMs: 0 })).toBe("run");
  });

  it("waits for the tree while the hosts may still be loading", () => {
    expect(commandStep({ found: false, waitedMs: 2_000 })).toBe("wait");
  });

  it("gives up once the wait is over", () => {
    expect(commandStep({ found: false, waitedMs: COMMAND_WAIT_MS })).toBe("give up");
  });
});

