import type { PermissionRequest, RequestKind } from "./agent-feed";
import type { ActionKind } from "./queues";

// What Inbox shows for a pending permission request and what each of its buttons answers.
// Every answer is `respondToPermission({ requestId, response })` on the request's agent, or opens
// the agent. Nothing here sends text: a plain send would clear the pending request.

/** Paseo's AgentPermissionResponse, as far as the sidebar answers. */
export type PermissionResponse =
  | { behavior: "allow"; selectedActionId?: string; updatedInput?: Record<string, unknown> }
  | { behavior: "deny"; selectedActionId: string; message: string };

export type PermissionAnswer =
  | { kind: "respond"; response: PermissionResponse }
  /** No call: the user answers in the agent view. */
  | { kind: "openAgent" };

export interface PermissionButton {
  label: string;
  kind: ActionKind;
  answer: PermissionAnswer;
}

export interface Question {
  question: string;
  header: string;
  options: { label: string }[];
  multiSelect: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/**
 * `input.questions` as Paseo's question form reads it (`parseQuestionFormQuestions`): every
 * question needs string `question` and `header` and an options array of string labels.
 */
export function parseQuestions(input: unknown): Question[] | null {
  if (!isRecord(input) || !Array.isArray(input.questions)) return null;
  const questions: Question[] = [];
  for (const item of input.questions as unknown[]) {
    if (!isRecord(item)) return null;
    if (typeof item.question !== "string" || typeof item.header !== "string") return null;
    if (!Array.isArray(item.options)) return null;
    const options: { label: string }[] = [];
    for (const option of item.options as unknown[]) {
      if (!isRecord(option) || typeof option.label !== "string") return null;
      options.push({ label: option.label });
    }
    questions.push({
      question: item.question,
      header: item.header,
      options,
      multiSelect: item.multiSelect === true,
    });
  }
  return questions.length > 0 ? questions : null;
}

const DENIED = "Denied by user";
const OPEN_AGENT: PermissionAnswer = { kind: "openAgent" };

/**
 * The one question the sidebar answers in place: single-select with 1 to 4 options and a header
 * to key the answer by. Claude rejects answers keyed by a blank header.
 */
function singleChoice(request: PermissionRequest): Question | null {
  const questions = parseQuestions(request.input);
  if (questions === null || questions.length !== 1) return null;
  const only = questions[0]!;
  if (only.multiSelect || only.options.length < 1 || only.options.length > 4) return null;
  if (only.header.trim() === "") return null;
  return only;
}

/** The request's buttons in order. Plans and anything the sidebar can't answer open the agent. */
export function permissionButtons(request: PermissionRequest): PermissionButton[] {
  switch (request.kind) {
    case "plan":
      return [{ label: "Open plan", kind: "primary", answer: OPEN_AGENT }];
    case "question": {
      const question = singleChoice(request);
      if (question === null) return [{ label: "Reply…", kind: "primary", answer: OPEN_AGENT }];
      return [
        ...question.options.map(
          (option, index): PermissionButton => ({
            label: option.label,
            kind: index === 0 ? "primary" : "default",
            answer: {
              kind: "respond",
              response: {
                behavior: "allow",
                updatedInput: { ...request.input, answers: { [question.header]: option.label } },
              },
            },
          }),
        ),
        { label: "Reply…", kind: "ghost", answer: OPEN_AGENT },
      ];
    }
    case "unknown":
      return [{ label: "Open", kind: "primary", answer: OPEN_AGENT }];
    default: {
      if (request.actions && request.actions.length > 0)
        return request.actions.map((action) => ({
          label: action.label,
          kind: action.variant === "primary" ? "primary" : action.variant === "danger" ? "danger" : "default",
          answer: {
            kind: "respond",
            response:
              action.behavior === "allow"
                ? { behavior: "allow", selectedActionId: action.id }
                : { behavior: "deny", selectedActionId: action.id, message: DENIED },
          },
        }));
      return [
        {
          label: "Allow",
          kind: "primary",
          answer: { kind: "respond", response: { behavior: "allow", selectedActionId: "accept" } },
        },
        {
          label: "Deny",
          kind: "default",
          answer: {
            kind: "respond",
            response: { behavior: "deny", selectedActionId: "reject", message: DENIED },
          },
        },
      ];
    }
  }
}

/** Every `input.questions[].question` that is a string, however the rest is shaped. */
function questionTexts(request: PermissionRequest): string[] {
  const questions = request.input?.questions;
  if (!Array.isArray(questions)) return [];
  return questions.flatMap((item: unknown) =>
    isRecord(item) && typeof item.question === "string" && item.question.trim() !== ""
      ? [item.question]
      : [],
  );
}

function named(text: string | null): string | null {
  return text !== null && text.trim() !== "" ? text : null;
}

export function requestTitle(request: PermissionRequest): string {
  const title = named(request.title);
  switch (request.kind) {
    case "tool":
      return title === null ? request.name : `${request.name}: ${title}`;
    case "plan":
      return title ?? "Approve plan";
    case "question":
      return questionTexts(request)[0] ?? title ?? request.name;
    default:
      return title ?? request.name;
  }
}

/** Excerpt and its tooltip stop here. */
export const EXCERPT_MAX = 600;

function cut(text: string): string {
  return text.length > EXCERPT_MAX ? `${text.slice(0, EXCERPT_MAX - 1)}…` : text;
}

/** The excerpt box's text, monospace for tools; null when there's nothing to show. */
export function requestExcerpt(request: PermissionRequest): { text: string; mono: boolean } | null {
  let text = named(request.description);
  if (text === null && request.kind === "plan") {
    const planText = request.metadata?.planText;
    const plan = request.input?.plan;
    text = named(typeof planText === "string" ? planText : typeof plan === "string" ? plan : null);
  }
  return text === null ? null : { text: cut(text), mono: request.kind === "tool" };
}

const ICONS: Record<RequestKind, string> = {
  tool: "Terminal",
  plan: "ListChecks",
  question: "CircleHelp",
  mode: "SlidersHorizontal",
  other: "CircleAlert",
  unknown: "CircleAlert",
};

export function requestIcon(kind: RequestKind): string {
  return ICONS[kind];
}

/** What search matches on a request row besides its workspace. */
export function requestSearchText(request: PermissionRequest): string {
  return [request.name, request.title, request.description, ...questionTexts(request)]
    .filter((part): part is string => part !== null && part.trim() !== "")
    .join(" ");
}
