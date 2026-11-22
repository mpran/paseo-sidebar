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

/** A label assigned or removed from the picker; `inFlight` while its call runs. */
export type PendingLabel = LabelChoice & { inFlight: boolean };

/** Changes by label key, until the workspace's live labels show them. */
export type LabelChanges = ReadonlyMap<string, PendingLabel>;

/** The label picker's changes, for the one workspace it is open on. */
export interface PendingLabels {
  workspaceKey: string | null;
  changes: LabelChanges;
}

export const NO_PENDING_LABELS: PendingLabels = { workspaceKey: null, changes: new Map() };

export function pendingFor(workspaceKey: string): PendingLabels {
  return { workspaceKey, changes: new Map() };
}

/** The picker's rows: live choices with pending changes on top, A–Z. */
export function withPending(
  live: readonly LabelChoice[],
  changes: LabelChanges,
): (LabelChoice & { pending: boolean })[] {
  const byKey = new Map(live.map((choice) => [labelKey(choice.name), { ...choice, pending: false }]));
  for (const [key, change] of changes)
    byKey.set(key, { name: change.name, assigned: change.assigned, pending: change.inFlight });
  return [...byKey.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, choice]) => choice);
}

/** Pending changes the workspace's live labels don't show yet. */
export function unsettled(changes: LabelChanges, assigned: readonly string[]): LabelChanges {
  const live = new Set(assigned.map(labelKey));
  const next = new Map([...changes].filter(([key, change]) => live.has(key) !== change.assigned));
  return next.size === changes.size ? changes : next;
}

/** A press asked to set `change` on the workspace whose live labels are `assigned`. */
export function requested(
  pending: PendingLabels,
  workspaceKey: string,
  change: LabelChoice,
  assigned: readonly string[],
): PendingLabels {
  const kept = pending.workspaceKey === workspaceKey ? unsettled(pending.changes, assigned) : new Map();
  const changes = new Map(kept);
  changes.set(labelKey(change.name), { ...change, inFlight: true });
  return { workspaceKey, changes };
}

function updated(
  pending: PendingLabels,
  workspaceKey: string,
  key: string,
  update: (changes: Map<string, PendingLabel>, change: PendingLabel) => void,
): PendingLabels {
  const change = pending.changes.get(key);
  if (pending.workspaceKey !== workspaceKey || !change) return pending;
  const changes = new Map(pending.changes);
  update(changes, change);
  return { workspaceKey, changes };
}

/** The call succeeded; the change shows until the live labels catch up. */
export function landed(pending: PendingLabels, workspaceKey: string, key: string): PendingLabels {
  return updated(pending, workspaceKey, key, (changes, change) =>
    changes.set(key, { ...change, inFlight: false }),
  );
}

/** The call failed; the live state shows again. */
export function failed(pending: PendingLabels, workspaceKey: string, key: string): PendingLabels {
  return updated(pending, workspaceKey, key, (changes) => changes.delete(key));
}
