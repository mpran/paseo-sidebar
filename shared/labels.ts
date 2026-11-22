/** A workspace label in the Labels picker. */
export interface LabelChoice {
  name: string;
  assigned: boolean;
}

/** Paseo stores label names with runs of whitespace collapsed and the ends trimmed. */
function tidy(name: string): string {
  return name.replace(/\s+/g, " ").trim();
}

/** Paseo matches label names ignoring case and extra spaces. */
export function labelKey(name: string): string {
  return tidy(name).toLowerCase();
}

/**
 * The labels the picker offers: every label a workspace on the same host carries, once each, A–Z,
 * with the workspace's own checked. Plugins can't read the host's label list, so a label no
 * workspace carries isn't offered.
 */
export function labelChoices(input: {
  assigned: readonly string[];
  onHost: readonly (readonly string[])[];
}): LabelChoice[] {
  const byKey = new Map<string, LabelChoice>();
  for (const name of input.assigned) {
    const key = labelKey(name);
    if (!byKey.has(key)) byKey.set(key, { name, assigned: true });
  }
  for (const labels of input.onHost)
    for (const name of labels) {
      const key = labelKey(name);
      if (!byKey.has(key)) byKey.set(key, { name, assigned: false });
    }
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, choice]) => choice);
}

/** The label a typed name means: an existing one with the same name, else a new one. */
export function newLabel(input: string, choices: readonly LabelChoice[]): LabelChoice | null {
  const name = tidy(input);
  if (name === "") return null;
  const key = labelKey(name);
  return choices.find((choice) => labelKey(choice.name) === key) ?? { name, assigned: false };
}

/** Labels assigned or removed from the picker, by label key, until the live labels show it. */
export type PendingLabels = ReadonlyMap<string, LabelChoice>;

/** The picker's rows: live choices with pending changes on top, A–Z. */
export function withPending(
  live: readonly LabelChoice[],
  pending: PendingLabels,
): (LabelChoice & { pending: boolean })[] {
  const byKey = new Map(live.map((choice) => [labelKey(choice.name), { ...choice, pending: false }]));
  for (const [key, change] of pending) byKey.set(key, { ...change, pending: true });
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, choice]) => choice);
}

/** Pending changes the workspace's live labels don't show yet. */
export function unsettled(pending: PendingLabels, assigned: readonly string[]): PendingLabels {
  const live = new Set(assigned.map(labelKey));
  const next = new Map([...pending].filter(([key, change]) => live.has(key) !== change.assigned));
  return next.size === pending.size ? pending : next;
}
