import type { FolderNode, ProjectNode, WorkspaceNode } from "./tree";

/**
 * Lowercases one character at a time, keeping any character whose lowercase form has another
 * length (e.g. "İ"), so offsets in the folded text are offsets in the original.
 */
export function foldCase(text: string): string {
  let folded = "";
  for (const char of text) {
    const lower = char.toLowerCase();
    folded += lower.length === char.length ? lower : char;
  }
  return folded;
}

/** The query's whitespace-separated terms, case-folded, without repeats. */
export function searchTerms(query: string): string[] {
  return [...new Set(foldCase(query).split(/\s+/).filter((term) => term !== ""))];
}

export function contains(text: string | null, term: string): boolean {
  return text !== null && foldCase(text).includes(term);
}

export interface SearchResult {
  /** Matching rows, their ancestors and the contents of matching folders and projects. */
  tree: (FolderNode | ProjectNode)[];
  /** Rows shown expanded while searching; null when the query is empty. */
  expanded: ReadonlySet<string> | null;
  /** Row keys whose own text matches every term. */
  matches: ReadonlySet<string>;
  /** Workspace row key → the agent titles that make it match, for workspaces their own text doesn't. */
  agentLines: ReadonlyMap<string, readonly string[]>;
  /** Workspace ref key of the first matching workspace in tree order. */
  firstWorkspace: string | null;
}

/** Fewest agent titles, picked greedily, that contain every term in `missing`; null if none do. */
export function coveringAgents(titles: readonly string[], missing: readonly string[]): string[] | null {
  const folded = titles.map(foldCase);
  const picked: string[] = [];
  let left = missing;
  while (left.length > 0) {
    let best = -1;
    let bestCount = 0;
    folded.forEach((title, index) => {
      const count = left.filter((term) => title.includes(term)).length;
      if (count > bestCount) {
        best = index;
        bestCount = count;
      }
    });
    if (best < 0) return null;
    const title = folded[best] as string;
    picked.push(titles[best] as string);
    left = left.filter((term) => !title.includes(term));
  }
  return picked;
}

const NO_PRS: ReadonlyMap<string, string> = new Map();

/**
 * The tree filtered to `terms` (from `searchTerms`). Every term must match one field of the same
 * row: a folder's or project's name, or a workspace's title, branch, PR number (`#N`, from
 * `prText` by workspace ref key) or one of its agents' titles.
 * A matching folder or project keeps all its contents; everything else keeps only the paths to
 * matches. Ancestors of matches are expanded, as are matching projects and the folders of a
 * matching folder's subtree. An empty query returns the tree as is.
 */
export function searchTree(
  tree: (FolderNode | ProjectNode)[],
  terms: readonly string[],
  agentTitles: ReadonlyMap<string, readonly string[]>,
  prText: ReadonlyMap<string, string> = NO_PRS,
): SearchResult {
  const matches = new Set<string>();
  const agentLines = new Map<string, readonly string[]>();
  if (terms.length === 0)
    return { tree, expanded: null, matches, agentLines, firstWorkspace: null };

  const expanded = new Set<string>();
  /** Rows that match or hold a match. */
  const hits = new Set<string>();
  let firstWorkspace: string | null = null;
  const nameMatches = (name: string) => terms.every((term) => contains(name, term));

  const visitWorkspace = (node: WorkspaceNode, whole: boolean): WorkspaceNode | null => {
    const pr = prText.get(node.workspaceKey) ?? null;
    const missing = terms.filter(
      (term) => !contains(node.title, term) && !contains(node.branch, term) && !contains(pr, term),
    );
    const agents =
      missing.length === 0 ? [] : coveringAgents(agentTitles.get(node.workspaceKey) ?? [], missing);
    const self = agents !== null;
    if (self) {
      matches.add(node.key);
      if (agents.length > 0) agentLines.set(node.key, agents);
      firstWorkspace ??= node.workspaceKey;
    }
    const workers = node.workers.flatMap((worker) => visitWorkspace(worker, whole) ?? []);
    const holds = workers.some((worker) => hits.has(worker.key));
    if (holds) expanded.add(node.key);
    if (self || holds) hits.add(node.key);
    return whole || self || holds ? { ...node, workers } : null;
  };

  const visitProject = (node: ProjectNode, inherited: boolean): ProjectNode | null => {
    const self = nameMatches(node.name);
    if (self) matches.add(node.key);
    const whole = inherited || self;
    const workspaces = node.workspaces.flatMap((item) => visitWorkspace(item, whole) ?? []);
    const holds = workspaces.some((item) => hits.has(item.key));
    if (self || holds) {
      hits.add(node.key);
      expanded.add(node.key);
    }
    return whole || holds ? { ...node, workspaces } : null;
  };

  const visitFolder = (node: FolderNode, inherited: boolean): FolderNode | null => {
    const self = nameMatches(node.name);
    if (self) matches.add(node.key);
    const whole = inherited || self;
    const children = node.children.flatMap(
      (child) =>
        (child.kind === "folder" ? visitFolder(child, whole) : visitProject(child, whole)) ?? [],
    );
    const holds = children.some((child) => hits.has(child.key));
    if (self || holds) hits.add(node.key);
    if (whole || holds) expanded.add(node.key);
    return whole || holds ? { ...node, children } : null;
  };

  const filtered = tree.flatMap(
    (node) => (node.kind === "folder" ? visitFolder(node, false) : visitProject(node, false)) ?? [],
  );
  return { tree: filtered, expanded, matches, agentLines, firstWorkspace };
}

/** The search expansion with the rows the user toggled while searching. */
export function withOverrides(
  base: ReadonlySet<string>,
  overrides: ReadonlyMap<string, boolean>,
): ReadonlySet<string> {
  if (overrides.size === 0) return base;
  const result = new Set(base);
  for (const [key, open] of overrides) {
    if (open) result.add(key);
    else result.delete(key);
  }
  return result;
}

/** Sorted, merged [start, end) ranges of every occurrence of every term in `text`. */
export function highlightRanges(text: string, terms: readonly string[]): [number, number][] {
  const folded = foldCase(text);
  const found: [number, number][] = [];
  for (const term of terms) {
    if (term === "") continue;
    for (let at = folded.indexOf(term); at >= 0; at = folded.indexOf(term, at + 1))
      found.push([at, at + term.length]);
  }
  found.sort((left, right) => left[0] - right[0] || left[1] - right[1]);
  const merged: [number, number][] = [];
  for (const range of found) {
    const last = merged[merged.length - 1];
    if (last && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  return merged;
}

export interface Segment {
  text: string;
  match: boolean;
}

/** `text` split into plain and highlighted parts. */
export function highlightSegments(text: string, terms: readonly string[]): Segment[] {
  const segments: Segment[] = [];
  let at = 0;
  for (const [start, end] of highlightRanges(text, terms)) {
    if (start > at) segments.push({ text: text.slice(at, start), match: false });
    segments.push({ text: text.slice(start, end), match: true });
    at = end;
  }
  if (at < text.length || segments.length === 0)
    segments.push({ text: text.slice(at), match: false });
  return segments;
}
