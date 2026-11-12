/** Same format as the SDK ref key: JSON.stringify([hostId, id]). */
export function projectKey(hostId: string, projectId: string): string {
  return JSON.stringify([hostId, projectId]);
}

/** A ref key parses to its host and id; anything else is a legacy (v1) bare project id. */
export function parsePlacementKey(key: string): { hostId: string; id: string } | null {
  if (!key.startsWith("[")) return null;
  let value: unknown;
  try {
    value = JSON.parse(key);
  } catch {
    return null;
  }
  if (
    Array.isArray(value) &&
    value.length === 2 &&
    typeof value[0] === "string" &&
    typeof value[1] === "string"
  )
    return { hostId: value[0], id: value[1] };
  return null;
}

/** The live project ref key a placement key points at, or null. */
export function resolvePlacement(key: string, liveKeys: Iterable<string>): string | null {
  const parsed = parsePlacementKey(key);
  for (const live of liveKeys) {
    if (parsed) {
      if (live === key) return live;
    } else if (parsePlacementKey(live)?.id === key) return live;
  }
  return null;
}

/**
 * Rewrites legacy keys that resolve to a live project to its ref key and keeps every other key
 * as is. Nothing is ever dropped: at startup only some projects may have loaded, which looks
 * the same as projects that left Paseo. An existing ref key wins over a legacy key for the same
 * project.
 */
export function normalizePlacements(
  placements: Readonly<Record<string, string>>,
  liveKeys: ReadonlySet<string>,
): Record<string, string> {
  const result: Record<string, string> = {};
  const legacy: [string, string][] = [];
  for (const [key, folderId] of Object.entries(placements)) {
    if (parsePlacementKey(key) || resolvePlacement(key, liveKeys) === null) result[key] = folderId;
    else legacy.push([key, folderId]);
  }
  for (const [key, folderId] of legacy) {
    const resolved = resolvePlacement(key, liveKeys) as string;
    if (!(resolved in result)) result[resolved] = folderId;
  }
  return result;
}
