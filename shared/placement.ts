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
 * Rewrites legacy keys to ref keys and drops keys that match no live project. A ref key whose
 * host has no live project is kept: the host is offline, not the project gone. With no live
 * projects at all nothing is known yet, so nothing changes.
 */
export function normalizePlacements(
  placements: Readonly<Record<string, string>>,
  liveKeys: ReadonlySet<string>,
): Record<string, string> {
  if (liveKeys.size === 0) return { ...placements };
  const liveHosts = new Set<string>();
  for (const key of liveKeys) {
    const parsed = parsePlacementKey(key);
    if (parsed) liveHosts.add(parsed.hostId);
  }
  const result: Record<string, string> = {};
  const legacy: [string, string][] = [];
  for (const [key, folderId] of Object.entries(placements)) {
    const parsed = parsePlacementKey(key);
    if (!parsed) legacy.push([key, folderId]);
    else if (liveKeys.has(key) || !liveHosts.has(parsed.hostId)) result[key] = folderId;
  }
  for (const [key, folderId] of legacy) {
    const resolved = resolvePlacement(key, liveKeys);
    if (resolved !== null && !(resolved in result)) result[resolved] = folderId;
  }
  return result;
}
