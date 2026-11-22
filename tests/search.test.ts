import { describe, expect, it } from "vitest";
import type { Layout } from "../shared/layout";
import { projectKey } from "../shared/placement";
import {
  foldCase,
  highlightRanges,
  highlightSegments,
  searchTerms,
  searchTree,
  withOverrides,
} from "../shared/search";
import {
  type AgentInfo,
  type FolderNode,
  type ProjectInfo,
  type ProjectNode,
  type TreeNode,
  type WorkspaceInfo,
  buildTree,
  flattenTree,
  rowKey,
} from "../shared/tree";

const key = (id: string) => JSON.stringify(["mac", id]);
const P = (id: string) => projectKey("mac", id);
const F = (id: string) => rowKey("folder", id);
const PR = (id: string) => rowKey("project", P(id));
const W = (id: string) => rowKey("workspace", key(id));

const folder = (id: string, name: string, parentId: string | null = null) => ({
  id,
  name,
  parentId,
  pinnedAt: null,
});

function ws(
  id: string,
  project: string,
  options: Partial<Omit<WorkspaceInfo, "key" | "projectKey">> = {},
): WorkspaceInfo {
  return {
    key: key(id),
    projectKey: P(project),
    name: id,
    title: null,
    branch: null,
    pinnedAt: null,
    indicator: "done",
    indicatorLabel: "Done",
    parentAgentKey: null,
    archiving: false,
    statusEnteredAt: null,
    lastPromptAt: null,
    createdAt: null,
    background: false,
    directory: `/src/${id}`,
    labels: [],
    ...options,
  };
}
const agent = (id: string, workspace: string): AgentInfo => ({
  key: key(id),
  workspaceKey: key(workspace),
});

// Clients
//   Acme            (folder)
//     acme/api      (project)   ws: "Fix login" (fix/login), "Billing" (feat/billing)
//   Tools           (folder)
//     Scripts       (folder)
//       dotfiles    (project)   ws: "Shell setup" (main)
//   ops/infra       (project, top level)
//     "Coordinator" (coord) with worker "Deploy worker" in acme/api (cross project)
//   empty-proj      (project, top level, no workspaces)
const layout: Layout = {
  folders: [
    folder("clients", "Clients"),
    folder("acme", "Acme", "clients"),
    folder("tools", "Tools"),
    folder("scripts", "Scripts", "tools"),
  ],
  placements: { [P("api")]: "acme", [P("dot")]: "scripts" },
};
const projects: ProjectInfo[] = [
  { key: P("api"), name: "acme/api" },
  { key: P("dot"), name: "dotfiles" },
  { key: P("infra"), name: "ops/infra" },
  { key: P("empty"), name: "empty-proj" },
];
const workspaces: WorkspaceInfo[] = [
  ws("login", "api", { title: "Fix login", branch: "fix/login" }),
  ws("billing", "api", { title: "Billing", branch: "feat/billing" }),
  ws("shell", "dot", { title: "Shell setup", branch: "main" }),
  ws("coord", "infra", { title: "Coordinator", branch: "coord" }),
  ws("deploy", "api", { title: "Deploy worker", branch: "deploy", parentAgentKey: key("a-coord") }),
];
const agents: AgentInfo[] = [agent("a-coord", "coord")];
const tree = buildTree(layout, projects, workspaces, agents);
const noTitles = new Map<string, readonly string[]>();

function keys(nodes: readonly TreeNode[]): string[] {
  const out: string[] = [];
  const visit = (node: TreeNode) => {
    out.push(node.key);
    const children =
      node.kind === "folder" ? node.children : node.kind === "project" ? node.workspaces : node.workers;
    for (const child of children) visit(child);
  };
  for (const node of nodes) visit(node);
  return out;
}

const search = (query: string, titles: ReadonlyMap<string, readonly string[]> = noTitles) =>
  searchTree(tree, searchTerms(query), titles);

describe("searchTerms", () => {
  it("splits on whitespace, folds case and drops empty parts", () => {
    expect(searchTerms("  Fix\tLOGIN \n")).toEqual(["fix", "login"]);
  });

  it("drops repeated terms", () => {
    expect(searchTerms("api API")).toEqual(["api"]);
  });

  it("is empty for a blank query", () => {
    expect(searchTerms("   ")).toEqual([]);
  });
});

describe("foldCase", () => {
  it("lowercases without changing the length, so ranges map back onto the original", () => {
    expect(foldCase("AbC")).toBe("abc");
    // "İ".toLowerCase() is two code units; folding keeps it as is.
    expect(foldCase("İx").length).toBe(2);
  });
});

describe("searchTree with an empty query", () => {
  it("returns the tree itself and matches nothing", () => {
    const result = search("  ");
    expect(result.tree).toBe(tree);
    expect(result.expanded).toBeNull();
    expect(result.matches.size).toBe(0);
    expect(result.firstWorkspace).toBeNull();
  });
});

describe("searchTree fields", () => {
  it("matches folder names", () => {
    expect(search("scrip").matches).toEqual(new Set([F("scripts")]));
  });

  it("matches project display names", () => {
    expect(search("infra").matches).toEqual(new Set([PR("infra")]));
  });

  it("matches workspace display names, falling back to the name", () => {
    expect(search("billing").matches.has(W("billing"))).toBe(true);
    const untitled = buildTree(layout, projects, [ws("raw-name", "dot")], []);
    expect(searchTree(untitled, searchTerms("raw-name"), noTitles).matches).toEqual(
      new Set([W("raw-name")]),
    );
  });

  it("matches workspace branches", () => {
    expect(search("fix/").matches).toEqual(new Set([W("login")]));
  });

  it("matches agent titles", () => {
    const titles = new Map([[key("shell"), ["Install zsh plugins"]]]);
    expect(search("zsh", titles).matches).toEqual(new Set([W("shell")]));
  });

  it("is case-insensitive", () => {
    expect(search("SHELL").matches).toEqual(new Set([W("shell")]));
  });
});

describe("searchTree AND matching", () => {
  it("needs every term to match the same row", () => {
    expect(search("fix login").matches).toEqual(new Set([W("login")]));
    // "acme" is the project's, "login" the workspace's: no single row has both.
    expect(search("acme login").matches.size).toBe(0);
  });

  it("lets terms match different fields of one workspace", () => {
    expect(search("billing feat/").matches).toEqual(new Set([W("billing")]));
  });

  it("returns an empty tree when nothing matches", () => {
    const result = search("nothing-here");
    expect(result.tree).toEqual([]);
    expect(result.firstWorkspace).toBeNull();
  });
});

describe("searchTree ancestors", () => {
  it("keeps a matching workspace's project and folders, and expands them", () => {
    const result = search("shell");
    expect(keys(result.tree)).toEqual([F("tools"), F("scripts"), PR("dot"), W("shell")]);
    expect(result.expanded).toEqual(new Set([F("tools"), F("scripts"), PR("dot")]));
  });

  it("keeps a nested folder's parents", () => {
    expect(keys(search("scripts").tree).slice(0, 2)).toEqual([F("tools"), F("scripts")]);
  });

  it("keeps a cross-project worker under its coordinator and the coordinator's project", () => {
    const result = search("deploy");
    expect(keys(result.tree)).toEqual([PR("infra"), W("coord"), W("deploy")]);
    expect(result.expanded).toEqual(new Set([PR("infra"), W("coord")]));
    expect(result.matches).toEqual(new Set([W("deploy")]));
  });

  it("keeps workers nested twice", () => {
    const nested = buildTree(
      layout,
      projects,
      [
        ws("top", "infra", { title: "Top" }),
        ws("mid", "infra", { title: "Mid", parentAgentKey: key("a-top") }),
        ws("leaf", "infra", { title: "Leaf", parentAgentKey: key("a-mid") }),
      ],
      [agent("a-top", "top"), agent("a-mid", "mid")],
    );
    const result = searchTree(nested, searchTerms("leaf"), noTitles);
    expect(keys(result.tree)).toEqual([PR("infra"), W("top"), W("mid"), W("leaf")]);
    expect(result.expanded).toEqual(new Set([PR("infra"), W("top"), W("mid")]));
  });

  it("drops a coordinator's workers that don't match", () => {
    const result = search("coordinator");
    const coordinator = (result.tree[0] as ProjectNode).workspaces[0];
    expect(coordinator?.workers).toEqual([]);
  });

  it("leaves non-matching siblings out", () => {
    expect(keys(search("billing").tree)).toEqual([F("clients"), F("acme"), PR("api"), W("billing")]);
  });

  it("orders the result like the tree", () => {
    expect(keys(search("e").tree)[0]).toBe(F("clients"));
  });
});

describe("searchTree full contents", () => {
  it("shows every active workspace of a project that matches by name", () => {
    const result = search("acme/api");
    expect(keys(result.tree)).toEqual([
      F("clients"),
      F("acme"),
      PR("api"),
      W("billing"),
      W("login"),
    ]);
    expect(result.expanded?.has(PR("api"))).toBe(true);
    expect(result.matches).toEqual(new Set([PR("api")]));
  });

  it("keeps nested workers inside a matching project, collapsed", () => {
    const result = search("ops/infra");
    expect(keys(result.tree)).toEqual([PR("infra"), W("coord"), W("deploy")]);
    expect(result.expanded).toEqual(new Set([PR("infra")]));
  });

  it("shows a matching folder's whole subtree with its folders expanded", () => {
    const result = search("tools");
    expect(keys(result.tree)).toEqual([F("tools"), F("scripts"), PR("dot"), W("shell")]);
    expect(result.expanded).toEqual(new Set([F("tools"), F("scripts")]));
    expect(result.matches).toEqual(new Set([F("tools")]));
  });

  it("still expands toward matches inside a matching folder", () => {
    const result = searchTree(
      buildTree(
        { folders: [folder("s", "shell stuff")], placements: { [P("dot")]: "s" } },
        projects,
        workspaces,
        agents,
      ),
      searchTerms("shell"),
      noTitles,
    );
    expect(result.matches).toEqual(new Set([F("s"), W("shell")]));
    expect(result.expanded).toEqual(new Set([F("s"), PR("dot")]));
  });

  it("keeps an empty matching project", () => {
    const result = search("empty");
    expect(keys(result.tree)).toEqual([PR("empty")]);
    expect(flattenTree(result.tree, result.expanded ?? new Set()).map((row) => row.kind)).toEqual([
      "project",
      "empty",
    ]);
  });

  it("keeps the full node's counts on filtered ancestors", () => {
    const acme = search("billing").tree[0] as FolderNode;
    expect(acme.projectCount).toBe(1);
    const api = (acme.children[0] as FolderNode).children[0] as ProjectNode;
    expect(api.workspaces).toHaveLength(1);
    expect(api.workspaceCount).toBe(2);
  });
});

describe("searchTree agent lines", () => {
  it("annotates a workspace that matches only through an agent", () => {
    const titles = new Map([[key("shell"), ["Review PR", "Install zsh plugins"]]]);
    expect(search("zsh", titles).agentLines).toEqual(
      new Map([[W("shell"), ["Install zsh plugins"]]]),
    );
  });

  it("doesn't annotate a workspace its own fields match", () => {
    const titles = new Map([[key("shell"), ["Shell agent"]]]);
    expect(search("shell", titles).agentLines.size).toBe(0);
  });

  it("matches terms split between the workspace and an agent", () => {
    const titles = new Map([[key("shell"), ["Install zsh plugins"]]]);
    const result = search("shell zsh", titles);
    expect(result.matches).toEqual(new Set([W("shell")]));
    expect(result.agentLines.get(W("shell"))).toEqual(["Install zsh plugins"]);
  });

  it("prefers the one agent that covers every remaining term", () => {
    const titles = new Map([[key("shell"), ["zsh only", "zsh and fish"]]]);
    expect(search("zsh fish", titles).agentLines.get(W("shell"))).toEqual(["zsh and fish"]);
  });

  it("lists more than one agent when no single one covers the terms", () => {
    const titles = new Map([[key("shell"), ["zsh only", "fish only"]]]);
    expect(search("zsh fish", titles).agentLines.get(W("shell"))).toEqual([
      "zsh only",
      "fish only",
    ]);
  });

  it("ignores agents of other workspaces", () => {
    const titles = new Map([[key("other"), ["zsh"]]]);
    expect(search("zsh", titles).tree).toEqual([]);
  });
});

describe("searchTree first workspace", () => {
  it("is the first matching workspace in tree order", () => {
    expect(search("i").firstWorkspace).toBe(key("billing"));
  });

  it("skips workspaces shown only as a matching project's contents", () => {
    expect(search("acme/api").firstWorkspace).toBeNull();
  });

  it("finds a worker", () => {
    expect(search("deploy").firstWorkspace).toBe(key("deploy"));
  });
});

describe("withOverrides", () => {
  it("applies the toggles made while searching on top of the search expansion", () => {
    const base = new Set(["a", "b"]);
    const result = withOverrides(base, new Map([["a", false], ["c", true]]));
    expect(result).toEqual(new Set(["b", "c"]));
    expect(base).toEqual(new Set(["a", "b"]));
  });

  it("returns the base set when nothing was toggled", () => {
    const base = new Set(["a"]);
    expect(withOverrides(base, new Map())).toBe(base);
  });
});

describe("highlightRanges", () => {
  it("finds every occurrence, case-insensitively", () => {
    expect(highlightRanges("Login and LOGIN", ["login"])).toEqual([
      [0, 5],
      [10, 15],
    ]);
  });

  it("covers several terms, sorted", () => {
    expect(highlightRanges("fix/login", ["login", "fix"])).toEqual([
      [0, 3],
      [4, 9],
    ]);
  });

  it("merges overlapping and touching ranges", () => {
    expect(highlightRanges("abcdef", ["abc", "bcd"])).toEqual([[0, 4]]);
    expect(highlightRanges("abcdef", ["ab", "cd"])).toEqual([[0, 4]]);
    expect(highlightRanges("aaaa", ["aa"])).toEqual([[0, 4]]);
  });

  it("is empty without terms or matches", () => {
    expect(highlightRanges("abc", [])).toEqual([]);
    expect(highlightRanges("abc", ["x"])).toEqual([]);
  });
});

describe("highlightSegments", () => {
  it("splits text into plain and matched parts", () => {
    expect(highlightSegments("Fix login", ["login"])).toEqual([
      { text: "Fix ", match: false },
      { text: "login", match: true },
    ]);
  });

  it("returns the whole text as one plain part without matches", () => {
    expect(highlightSegments("abc", ["x"])).toEqual([{ text: "abc", match: false }]);
  });
});

describe("searchTree by PR number", () => {
  const prs = new Map([
    [key("login"), "#412"],
    [key("deploy"), "#77"],
  ]);
  const byPr = (query: string) => searchTree(tree, searchTerms(query), noTitles, prs);

  it("matches #N and N", () => {
    for (const query of ["#412", "412"]) {
      const result = byPr(query);
      expect([...result.matches]).toEqual([W("login")]);
      expect(result.firstWorkspace).toBe(key("login"));
    }
  });

  it("needs every term on the same row", () => {
    expect([...byPr("412 login").matches]).toEqual([W("login")]);
    expect([...byPr("412 billing").matches]).toEqual([]);
  });

  it("reaches a worker through its coordinator", () => {
    const result = byPr("#77");
    expect(result.matches.has(W("deploy"))).toBe(true);
    expect(result.expanded?.has(W("coord"))).toBe(true);
  });

  it("matches nothing without PR numbers, e.g. while the feed is in error", () => {
    expect(search("#412").matches.size).toBe(0);
  });
});
