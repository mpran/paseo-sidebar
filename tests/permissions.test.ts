import { describe, expect, it } from "vitest";
import { type PermissionRequest, parseAgent } from "../shared/agent-feed";
import {
  EXCERPT_MAX,
  parseQuestions,
  permissionButtons,
  requestExcerpt,
  requestIcon,
  requestSearchText,
  requestTitle,
} from "../shared/permissions";

const req = (fields: Partial<PermissionRequest> = {}): PermissionRequest => ({
  id: "r1",
  name: "Bash",
  kind: "tool",
  title: null,
  description: null,
  input: null,
  actions: null,
  metadata: null,
  ...fields,
});

const question = (options: number, fields: Record<string, unknown> = {}) => ({
  question: "Which database?",
  header: "Database",
  options: Array.from({ length: options }, (_, index) => ({ label: `Option ${index + 1}` })),
  ...fields,
});

/** Label, kind and what the press does, as one line each. */
const summary = (request: PermissionRequest) =>
  permissionButtons(request).map((button) => [button.label, button.kind, button.answer]);

describe("permission buttons", () => {
  it("offers one button per action, in order, with the variant mapped and the deny message", () => {
    const request = req({
      actions: [
        { id: "once", label: "Allow once", behavior: "allow", variant: "primary" },
        { id: "always", label: "Always", behavior: "allow", variant: "secondary" },
        { id: "no", label: "Deny", behavior: "deny", variant: "danger" },
        { id: "odd", label: "Odd", behavior: "deny", variant: "sparkly" },
        { id: "plain", label: "Plain", behavior: "allow", variant: null },
      ],
    });
    expect(summary(request)).toEqual([
      ["Allow once", "primary", { kind: "respond", response: { behavior: "allow", selectedActionId: "once" } }],
      ["Always", "default", { kind: "respond", response: { behavior: "allow", selectedActionId: "always" } }],
      [
        "Deny",
        "danger",
        { kind: "respond", response: { behavior: "deny", selectedActionId: "no", message: "Denied by user" } },
      ],
      [
        "Odd",
        "default",
        { kind: "respond", response: { behavior: "deny", selectedActionId: "odd", message: "Denied by user" } },
      ],
      ["Plain", "default", { kind: "respond", response: { behavior: "allow", selectedActionId: "plain" } }],
    ]);
  });

  it("parses an action with an extra intent field and ignores the field", () => {
    const { parse } = parseAgent("mac", {
      id: "a1",
      pendingPermissions: [
        {
          id: "r1",
          name: "Bash",
          kind: "tool",
          actions: [{ id: "once", label: "Allow once", behavior: "allow", variant: "primary", intent: "allow_once" }],
        },
      ],
    });
    if (parse.kind !== "ok") throw new Error(`expected ok, got ${parse.kind}`);
    const request = parse.agent.requests[0]!;
    expect(request.actions).toEqual([{ id: "once", label: "Allow once", behavior: "allow", variant: "primary" }]);
    expect(summary(request)).toEqual([
      ["Allow once", "primary", { kind: "respond", response: { behavior: "allow", selectedActionId: "once" } }],
    ]);
  });

  it("offers Allow and Deny for tool, mode and other requests without actions", () => {
    for (const kind of ["tool", "mode", "other"] as const)
      for (const actions of [null, []])
        expect(summary(req({ kind, actions }))).toEqual([
          ["Allow", "primary", { kind: "respond", response: { behavior: "allow", selectedActionId: "accept" } }],
          [
            "Deny",
            "default",
            {
              kind: "respond",
              response: { behavior: "deny", selectedActionId: "reject", message: "Denied by user" },
            },
          ],
        ]);
  });

  it("offers only Open plan for a plan, with or without actions", () => {
    const open = [["Open plan", "primary", { kind: "openAgent" }]];
    expect(summary(req({ kind: "plan" }))).toEqual(open);
    expect(
      summary(
        req({ kind: "plan", actions: [{ id: "implement", label: "Implement", behavior: "allow", variant: "primary" }] }),
      ),
    ).toEqual(open);
  });

  it("answers one single-select question with 1 to 4 options in place, keeping the input", () => {
    const input = { questions: [question(2)], extra: 1 };
    expect(summary(req({ kind: "question", input }))).toEqual([
      [
        "Option 1",
        "primary",
        {
          kind: "respond",
          response: {
            behavior: "allow",
            updatedInput: { questions: input.questions, extra: 1, answers: { Database: "Option 1" } },
          },
        },
      ],
      [
        "Option 2",
        "default",
        {
          kind: "respond",
          response: {
            behavior: "allow",
            updatedInput: { questions: input.questions, extra: 1, answers: { Database: "Option 2" } },
          },
        },
      ],
      ["Reply…", "ghost", { kind: "openAgent" }],
    ]);
    expect(permissionButtons(req({ kind: "question", input: { questions: [question(1)] } })).map((b) => b.label)).toEqual([
      "Option 1",
      "Reply…",
    ]);
    expect(permissionButtons(req({ kind: "question", input: { questions: [question(4)] } }))).toHaveLength(5);
  });

  it("ignores a question's actions and the original input stays untouched", () => {
    const input = { questions: [question(1)] };
    const buttons = permissionButtons(
      req({ kind: "question", input, actions: [{ id: "x", label: "X", behavior: "allow", variant: null }] }),
    );
    expect(buttons.map((b) => b.label)).toEqual(["Option 1", "Reply…"]);
    expect(input).toEqual({ questions: [question(1)] });
  });

  it("offers only Reply… for every other question", () => {
    const reply = [["Reply…", "primary", { kind: "openAgent" }]];
    for (const input of [
      { questions: [question(5)] },
      { questions: [question(2, { multiSelect: true })] },
      { questions: [question(2), question(2)] },
      { questions: [question(0)] },
      { questions: "junk" },
      { questions: [question(2, { header: 3 })] },
      { questions: [] },
      null,
    ])
      expect(summary(req({ kind: "question", input }))).toEqual(reply);
  });

  it("offers only Reply… for a question whose header is blank after trimming", () => {
    for (const header of ["", "   ", "\t\n"])
      expect(summary(req({ kind: "question", input: { questions: [question(2, { header })] } }))).toEqual([
        ["Reply…", "primary", { kind: "openAgent" }],
      ]);
  });

  it("offers Open for an unknown kind", () => {
    expect(summary(req({ kind: "unknown", actions: [{ id: "a", label: "A", behavior: "allow", variant: null }] }))).toEqual([
      ["Open", "primary", { kind: "openAgent" }],
    ]);
  });
});

describe("parseQuestions", () => {
  it("reads questions as Paseo's question form does", () => {
    expect(
      parseQuestions({
        questions: [{ question: "Q", header: "H", options: [{ label: "A", description: "d" }], multiSelect: true }],
      }),
    ).toEqual([{ question: "Q", header: "H", options: [{ label: "A" }], multiSelect: true }]);
    expect(parseQuestions({ questions: [{ question: "Q", header: "H", options: [] }] })).toEqual([
      { question: "Q", header: "H", options: [], multiSelect: false },
    ]);
  });

  it("refuses junk anywhere", () => {
    expect(parseQuestions(null)).toBeNull();
    expect(parseQuestions({})).toBeNull();
    expect(parseQuestions({ questions: {} })).toBeNull();
    expect(parseQuestions({ questions: [] })).toBeNull();
    expect(parseQuestions({ questions: [null] })).toBeNull();
    expect(parseQuestions({ questions: [{ question: "Q", header: "H" }] })).toBeNull();
    expect(parseQuestions({ questions: [{ question: "Q", header: "H", options: [{ label: 1 }] }] })).toBeNull();
    expect(parseQuestions({ questions: [{ question: "Q", header: "H", options: [3] }] })).toBeNull();
  });
});

describe("request text", () => {
  it("titles each kind", () => {
    expect(requestTitle(req({ kind: "tool" }))).toBe("Bash");
    expect(requestTitle(req({ kind: "tool", title: "Run tests" }))).toBe("Bash: Run tests");
    expect(requestTitle(req({ kind: "plan" }))).toBe("Approve plan");
    expect(requestTitle(req({ kind: "plan", title: "Ship it" }))).toBe("Ship it");
    expect(requestTitle(req({ kind: "question", input: { questions: [question(9)] }, title: "T" }))).toBe(
      "Which database?",
    );
    expect(requestTitle(req({ kind: "question", input: { questions: "x" }, title: "T" }))).toBe("T");
    expect(requestTitle(req({ kind: "question", name: "AskUser" }))).toBe("AskUser");
    for (const kind of ["mode", "other", "unknown"] as const) {
      expect(requestTitle(req({ kind, title: "Switch" }))).toBe("Switch");
      expect(requestTitle(req({ kind }))).toBe("Bash");
    }
  });

  it("takes the excerpt from the description, a plan's text, monospace for tools", () => {
    expect(requestExcerpt(req({ description: "npm test" }))).toEqual({ text: "npm test", mono: true });
    expect(requestExcerpt(req({ kind: "question", description: "Pick one" }))).toEqual({
      text: "Pick one",
      mono: false,
    });
    expect(requestExcerpt(req({ kind: "plan", description: "Do it" }))).toEqual({ text: "Do it", mono: false });
    expect(requestExcerpt(req({ kind: "plan", metadata: { planText: "1. A" }, input: { plan: "x" } }))).toEqual({
      text: "1. A",
      mono: false,
    });
    expect(requestExcerpt(req({ kind: "plan", metadata: { planText: 4 }, input: { plan: "2. B" } }))).toEqual({
      text: "2. B",
      mono: false,
    });
    expect(requestExcerpt(req({ kind: "plan", input: { plan: 1 } }))).toBeNull();
    expect(requestExcerpt(req({ description: "  " }))).toBeNull();
    expect(requestExcerpt(req({ kind: "mode" }))).toBeNull();
  });

  it("cuts the excerpt to 600 characters", () => {
    const long = "x".repeat(700);
    expect(requestExcerpt(req({ description: long }))?.text).toBe(`${"x".repeat(EXCERPT_MAX - 1)}…`);
    expect(EXCERPT_MAX).toBe(600);
  });

  it("names a Lucide icon per kind", () => {
    expect(["tool", "plan", "question", "mode", "other", "unknown"].map((kind) => requestIcon(kind as PermissionRequest["kind"]))).toEqual([
      "Terminal",
      "ListChecks",
      "CircleHelp",
      "SlidersHorizontal",
      "CircleAlert",
      "CircleAlert",
    ]);
  });

  it("searches name, title, description and question texts", () => {
    expect(
      requestSearchText(
        req({
          title: "T",
          description: "D",
          input: { questions: [{ question: "Q1" }, { question: "Q2" }, { question: 3 }, null] },
        }),
      ),
    ).toBe("Bash T D Q1 Q2");
    expect(requestSearchText(req())).toBe("Bash");
  });
});
