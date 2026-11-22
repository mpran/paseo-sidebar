import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { getPaseoClient, openExternalUrl, useHosts, usePaseo } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, TextInput, copyText } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type ScrollView as NativeScrollView,
  type TextInput as NativeTextInput,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { type AgentFeedStore, createAgentFeedStore, inboxBar } from "../shared/agent-feed";
import {
  type CatchUpInput,
  type CatchUpResult,
  captureCatchUpHold,
  catchUpEmpty,
  catchUpFooter,
  catchUpSections,
  catchUpStrip,
  firstRunDue,
  markAllSeen,
  markSeen,
} from "../shared/catchup";
import {
  CLEANUP_FOOTER,
  type ArchivePress,
  type BulkOutcome,
  type CleanupInput,
  type CleanupResult,
  archivePressOk,
  archiveSkippedToast,
  bulkArchiveToast,
  captureCleanupHold,
  cleanupEmpty,
  cleanupNotice,
  cleanupSections,
  cleanupStrip,
  currentCleanupSection,
  killToast,
  killUnavailableToast,
  liveKillTargets,
  restrictArchiveAll,
  runBulkArchive,
  runKills,
} from "../shared/cleanup";
import { COMMAND_WAIT_MS, type ViewCommand, commandStep } from "../shared/commands";
import {
  type Confirmation,
  archiveAllConfirmation,
  archiveConfirmation,
  archiveConfirmationFor,
  archiveRunConfirmation,
  branchDeletedConfirmation,
  deleteFolderConfirmation,
  killConfirmation,
} from "../shared/confirm";
import { type DragSubject, dropVerdict } from "../shared/drop";
import { shownWorkspaces } from "../shared/entities";
import {
  type LabelChoice,
  NO_PENDING_LABELS,
  type PendingLabels,
  failed,
  labelChoices,
  labelKey,
  landed,
  newLabel,
  pendingFor,
  requested,
  unsettled,
  withPending,
} from "../shared/labels";
import type { Size } from "../shared/geometry";
import { shownRisk } from "../shared/git";
import {
  type InboxResult,
  answerTarget,
  inboxEmpty,
  inboxFooter,
  inboxSectionKey,
  inboxSections,
  inboxStrip,
} from "../shared/inbox";
import {
  type Answer,
  type Answers,
  CONFIRM_TOAST,
  type FeedLookup,
  NO_ANSWERS,
  armReveal,
  dropReveal,
  heldWorkspaces,
  leaveInbox,
  nextCheck,
  press,
  rejected,
  resolved,
  settle,
} from "../shared/inbox-answers";
import { type NavKey, POINTER_FOCUS_MS, focusFromKeyboard, navigate } from "../shared/keyboard";
import {
  EMPTY_LAYOUT,
  GROUP_BYS,
  type GroupBy,
  type Layout,
  type ViewPrefs,
  isQueueMode,
} from "../shared/layout";
import {
  type ChoiceEntry,
  type MenuAction,
  displayMenu,
  menuFor,
  modeLabel,
  modeMenu,
  touchMenus,
} from "../shared/menu-items";
import { type LayoutOp, newFolderId } from "../shared/ops";
import {
  FEED_MESSAGES,
  type PrFeedStore,
  QUEUE_BAR_ORDER,
  QUEUE_FEED_MESSAGES,
  type WorkspaceFeedError,
  createPrFeedStore,
  feedLists,
  prKnown,
} from "../shared/pr";
import {
  type ComposerDraft,
  type SendAttempt,
  composerSend,
  composerTitle,
  draftFor,
  needsAnswer,
  nextAttempt,
  sendFailure,
  sentMessage,
} from "../shared/prompts";
import type { KillTarget, QueueAction, QueueHold } from "../shared/queues";
import {
  type RunsResult,
  captureRunsHold,
  findRun,
  flattenRuns,
  runArchivePlan,
  runArchiveStillOk,
  runsEmpty,
  runsFoldsToOpen,
  runsFooter,
  runsSections,
  runsStrip,
} from "../shared/runs";
import { searchTerms, searchTree, withOverrides } from "../shared/search";
import {
  type ShipInput,
  type ShipResult,
  captureShipHold,
  shipEmpty,
  shipSearchText,
  shipSections,
  shipStrip,
} from "../shared/ship";
import {
  TOP_LEVEL,
  type TreeRow,
  type WorkspaceInfo,
  buildTree,
  coordinatorMap,
  directContents,
  flattenTree,
  folderOptions,
  parentFolderName,
  rowKey,
  staleOpen,
} from "../shared/tree";
import {
  type Hold,
  type SectionNode,
  type ViewInput,
  activeHold,
  applyShownAbove,
  captureHold,
  flattenSections,
  focusSections,
  headerCollapsed,
  indexTree,
  localDayStart,
  nextHeld,
  nextHold,
  openCount,
  openGroups,
  pruneViewKeys,
  revealPath,
  searchSections,
  startsCollapsed,
  statusCounts,
  titleOf,
} from "../shared/views";
import { Composer } from "./composer";
import { ConfirmDialog } from "./confirm";
import { InlineName } from "./inline-name";
import {
  type Anchor,
  ChoiceList,
  FolderPickerList,
  LabelPickerList,
  MenuList,
  Popover,
  Sheet,
} from "./menu";
import { QueueEmpty, QueueFooter, Strip } from "./queues";
import { Divider, EmptyRow, INDENT, Row, RowContext, type RowEnvironment, rowName } from "./rows";
import { ClockContext, useMinuteClock } from "./use-clock";
import { Toast, useViewToast } from "./toast";
import { AgentFeed, AgentFeedBoundary, useAgentFeedBar, useAgentFeedData } from "./use-agent-feed";
import { useAgentDetails, useAgentTitles, useEntities, useQueueFields } from "./use-entities";
import { useLayout } from "./use-layout";
import {
  PrFeed,
  PrFeedBoundary,
  PrFeedContext,
  useFeedBar,
  useFeedBarFor,
  useFeedConnected,
  useFeedData,
  useFeedLoaded,
  useLoadedSignature,
  usePrFrom,
  usePrSearchText,
} from "./use-pr-feed";
import { useTerminalData } from "./use-terminals";
import { viewCommands } from "./view-commands";
import { CatchupDocument, NO_CATCHUP, useViewState } from "./use-view-state";
import {
  type ContextMenuPoint,
  type DropVerdict,
  type KeyInput,
  attachDropTarget,
  focusNode,
  isWeb,
  keyDownProps,
  watchDragEnd,
  watchFindShortcut,
  watchPointerDown,
  wheelProps,
} from "./web";

type NodeRow = Exclude<TreeRow, { kind: "empty" }>;

type MoveSubject =
  | { kind: "folder"; id: string; name: string }
  | { kind: "project"; key: string; name: string; folderId: string | null };

/** The open picker: where a folder or project moves, or a workspace's labels. */
type Picker =
  | { kind: "move"; subject: MoveSubject; anchor: Anchor | null }
  | {
      kind: "labels";
      workspaceKey: string;
      /** The row it opened from, for focus on close. */
      key: string;
      name: string;
      anchor: Anchor | null;
      keyboard: boolean;
    };

type Edit =
  | { kind: "folder"; key: string; folderId: string; initial: string }
  | { kind: "workspace"; key: string; workspaceKey: string; initial: string }
  | { kind: "new"; parentId: string | null };

/** The open prompt composer: one at a time, below its row. */
interface ComposerState {
  /** This opening; a send's message id and its result belong to it. */
  id: string;
  rowKey: string;
  workspaceKey: string;
  agentKey: string;
  /** The action that opened it, e.g. "Fix". */
  purpose: string;
  /** The starting text: the template, or the draft it had when its row went away. */
  prompt: string;
  /** Keeps the row in its section and place while the composer is open. */
  hold: QueueHold | null;
}

function newId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

interface PendingConfirm {
  confirmation: Confirmation;
  /** The row the menu was for; keyboard users get focus back on it after Cancel. */
  key: string;
  keyboard: boolean;
  /** Where keyboard focus goes after confirming, when the row itself goes away. */
  focusAfter: string | null;
  run(): void;
}

const NAV_KEYS = new Set<string>(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);
const SHEET_CLOSE_MS = 350;
const TOOLBAR = "toolbar";
const END = "end";
const NO_OVERRIDES: ReadonlyMap<string, boolean> = new Map();
const NO_ROWS: TreeRow[] = [];
const NO_SECTIONS: SectionNode[] = [];
const NO_ORDER: readonly WorkspaceFeedError[] = [];
const NO_KEYS: ReadonlySet<string> = new Set();
const FLASH_MS = 1600;
const GROUP_LABELS: Record<GroupBy, string> = {
  folder: "Folder",
  project: "Project",
  status: "Status",
  recency: "Recency",
};

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** What a request row's buttons show: the pressed one spins until its call resolves. */
function answeringOf(answer: Answer | undefined): { index: number; done: boolean } | null {
  return answer ? { index: answer.index, done: answer.doneAt !== null } : null;
}

/** Catch up's Gone rows: not pressable, no menu. */
function inert(row: NodeRow): boolean {
  return row.kind === "workspace" && row.node.queue?.gone === true;
}

function quoted(name: string): string {
  return `“${name}”`;
}

export function FoldersView({ theme, layout: host, active, navigation }: PluginSidebarViewProps) {
  const compact = host.compact;
  const touch = touchMenus(compact, Platform.OS);
  const paseo = usePaseo();
  // Every workspace, background ones included: view keys of a hidden workspace survive saves.
  const allEntities = useEntities();
  const [prStore] = useState(createPrFeedStore);
  const [agentStore] = useState(createAgentFeedStore);
  const { settings, run } = useLayout(allEntities.liveProjectKeys);
  const entitiesRef = useRef(allEntities);
  entitiesRef.current = allEntities;
  const editable = settings.status === "ready";
  // useSettings parses a new `values` object on every render; the revision tracks its content.
  const revision = settings.status === "ready" ? settings.revision : null;
  const layout = useMemo<Layout>(
    () => (settings.status === "ready" ? settings.values : EMPTY_LAYOUT),
    [settings.status, revision],
  );
  const {
    expanded,
    setExpanded,
    expand,
    collapsed,
    opened,
    setCollapsed,
    prefs,
    setPrefs,
    ready: viewReady,
  } = useViewState(layout, (state) =>
    // Runs keys of workspaces a loaded host no longer lists go on every save.
    pruneViewKeys(
      state,
      new Set(entitiesRef.current.workspaces.map((workspace) => workspace.key)),
      prStore.loaded,
      (workspaceKey) => feedLists(prStore, workspaceKey),
    ),
  );
  const showBackground = prefs.background === "show";
  const entities = useMemo(() => {
    const workspaces = shownWorkspaces(
      allEntities.workspaces,
      coordinatorMap(allEntities.workspaces, allEntities.agents),
      showBackground,
    );
    return workspaces === allEntities.workspaces ? allEntities : { ...allEntities, workspaces };
  }, [allEntities, showBackground]);
  const mode = prefs.mode;
  const queueMode = isQueueMode(mode);
  const dense = prefs.density === "compact" && !touch;
  const now = useMinuteClock();
  // Changes once a day, so derivations that use it don't rerun every minute.
  const midnight = localDayStart(now);
  const tree = useMemo(
    () => buildTree(layout, entities.projects, entities.workspaces, entities.agents),
    [layout, entities.projects, entities.workspaces, entities.agents],
  );
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const index = useMemo(() => indexTree(tree), [tree]);
  const coordinators = useMemo(
    () => coordinatorMap(entities.workspaces, entities.agents),
    [entities.workspaces, entities.agents],
  );
  const viewInput = useMemo<ViewInput>(
    () => ({ workspaces: entities.workspaces, coordinators, index, midnight }),
    [entities.workspaces, coordinators, index, midnight],
  );
  const workspaceByKey = useMemo(
    () => new Map(entities.workspaces.map((workspace) => [workspace.key, workspace])),
    [entities.workspaces],
  );
  /** Background workspaces too: their labels count in the picker. */
  const allWorkspaceByKey = useMemo(
    () => new Map(allEntities.workspaces.map((workspace) => [workspace.key, workspace])),
    [allEntities.workspaces],
  );

  // ---------------------------------------------------------------- queue data

  // Archive all re-checks each workspace on live data, so its feeds stay on through a mode switch.
  const [bulkRuns, setBulkRuns] = useState(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // Ship and Cleanup sort by PR and git state, agents and the workspace kind; Runs reads PRs, git
  // and agents.
  const sortsByFeed = mode === "ship" || mode === "cleanup" || mode === "runs" || bulkRuns > 0;
  // Inbox reads PRs for its Finished badges and agents for its requests.
  const inboxOn = mode === "inbox";
  // Catch up compares PRs, and needs each host's feed loaded before Gone or its first run.
  const catchupOn = mode === "catchup";
  const feed = useFeedData(prStore, sortsByFeed || inboxOn || catchupOn);
  const feedLoaded = useFeedLoaded(prStore, sortsByFeed);
  // Archive run and Catch up read `loaded` per host, which the inputs below don't change with.
  const loadedHosts = useLoadedSignature(prStore, mode === "runs" || catchupOn);
  const feedConnected = useFeedConnected(prStore, catchupOn);
  const agentDetails = useAgentDetails(sortsByFeed || inboxOn);
  const agentFeed = useAgentFeedData(agentStore, inboxOn);
  const queueFields = useQueueFields(sortsByFeed);
  const shipInput = useMemo<ShipInput>(
    () => ({
      ...viewInput,
      ...feed,
      agents: agentDetails.agents,
      fields: queueFields,
      loaded: prStore.loaded,
    }),
    [viewInput, feed.prs, feed.gits, feed.health, agentDetails.agents, queueFields, prStore],
  );
  const terminals = useTerminalData(mode === "cleanup" || bulkRuns > 0);
  const cleanupInput = useMemo<CleanupInput>(
    () => ({
      ...shipInput,
      terminals: terminals.data.byWorkspace,
      terminalsKnown: terminals.data.known,
      now,
    }),
    [shipInput, terminals.data.byWorkspace, terminals.data.known, now],
  );
  // What a confirm re-checks against: the latest render's input with the feed as it is now.
  const cleanupInputRef = useRef(cleanupInput);
  cleanupInputRef.current = cleanupInput;
  const liveInput = useCallback(
    (): CleanupInput => ({
      ...cleanupInputRef.current,
      prs: prStore.prs(),
      gits: prStore.gits(),
      health: prStore.health(),
      loaded: prStore.loaded,
    }),
    [prStore],
  );

  // Reported by CatchupDocument, which is mounted only while Catch up shows.
  const [catchup, setCatchup] = useState(NO_CATCHUP);
  const hosts = useHosts();
  const hostsRef = useRef(hosts);
  hostsRef.current = hosts;
  const hostStates = hosts.map((host) => `${host.serverId}:${host.status}`).join("\n");
  const catchUpInput = useMemo<CatchUpInput>(
    () => ({
      ...viewInput,
      prs: feed.prs,
      gits: feed.gits,
      health: feed.health,
      loaded: prStore.loaded,
      feedLists: (workspaceKey) => feedLists(prStore, workspaceKey),
      prKnown: (workspaceKey) => prKnown(prStore, workspaceKey),
      connected: feedConnected,
    }),
    // `feed.gits` is also rebuilt whenever a host's feed changes, which is when `feedLists` and
    // `prKnown` can.
    [viewInput, feed.prs, feed.gits, feed.health, prStore, feedConnected, loadedHosts],
  );
  const catchUpInputRef = useRef(catchUpInput);
  catchUpInputRef.current = catchUpInput;
  /** The baseline the first run wrote this session: the empty list says tracking starts now. */
  const [firstRunAt, setFirstRunAt] = useState<string | null>(null);

  // ---------------------------------------------------------------- held row

  const [composer, setComposer] = useState<ComposerState | null>(null);
  /** The text of a composer whose row went away, until it reopens or another one opens. */
  const draft = useRef<ComposerDraft | null>(null);
  /** The composer whose send is in flight; it can't be cancelled meanwhile. */
  const sending = useRef<string | null>(null);

  const activeKey = active.workspace?.key ?? null;
  // The workspaces as the last committed render saw them: ahead of the read an open triggers.
  const seen = useRef<ReadonlyMap<string, WorkspaceInfo>>(workspaceByKey);
  useEffect(() => {
    seen.current = workspaceByKey;
  }, [workspaceByKey]);
  const [held, setHeld] = useState<{
    activeKey: string | null;
    hold: Hold | null;
    /** A queue mode's hold; it records its mode, so it doesn't carry to another. */
    queue: QueueHold | null;
  }>({ activeKey: null, hold: null, queue: null });
  const captureQueueHold = (workspace: WorkspaceInfo | undefined): QueueHold | null => {
    if (!workspace) return null;
    if (mode === "ship") return captureShipHold(workspace, shipInput);
    if (mode === "runs") return captureRunsHold(workspace, shipInput);
    if (mode === "catchup") return captureCatchUpHold(workspace, catchup.read(), catchUpInput);
    return mode === "cleanup" ? captureCleanupHold(workspace, cleanupInput) : null;
  };
  if (held.activeKey !== activeKey) {
    const before = activeKey === null ? undefined : seen.current.get(activeKey);
    setHeld({
      activeKey,
      hold: nextHold(held.hold, held.activeKey, activeKey, before, midnight),
      queue: nextHeld(held.queue, held.activeKey, activeKey, () => captureQueueHold(before)),
    });
  }
  const hold = activeHold(held.hold, activeKey);
  const queueHold = held.queue?.workspaceKey === activeKey ? held.queue : null;

  // ---------------------------------------------------------------- modes

  const focus = useMemo(
    () => (mode === "focus" ? focusSections(viewInput, hold) : null),
    [mode, viewInput, hold],
  );
  const modeTree = useMemo(
    () => (focus ? applyShownAbove(tree, focus.shown, prefs.shownAbove) : tree),
    [focus, tree, prefs.shownAbove],
  );
  const groups = useMemo(
    () => (mode === "open" ? openGroups(viewInput, prefs.groupBy) : null),
    [mode, viewInput, prefs.groupBy],
  );
  // The last result, so unchanged rows keep their node and their Row doesn't re-render.
  const lastShip = useRef<ShipResult | null>(null);
  const ship = useMemo(() => {
    const holds = [queueHold, composer?.hold ?? null];
    const result = mode === "ship" ? shipSections(shipInput, holds, lastShip.current) : null;
    lastShip.current = result;
    return result;
  }, [mode, shipInput, queueHold, composer?.hold]);
  const lastCleanup = useRef<CleanupResult | null>(null);
  const cleanup = useMemo(() => {
    const holds = [queueHold];
    const result = mode === "cleanup" ? cleanupSections(cleanupInput, holds, lastCleanup.current) : null;
    lastCleanup.current = result;
    return result;
  }, [mode, cleanupInput, queueHold]);
  const lastRuns = useRef<RunsResult | null>(null);
  const runs = useMemo(() => {
    const holds = [queueHold, composer?.hold ?? null];
    const result = mode === "runs" ? runsSections(shipInput, holds, lastRuns.current) : null;
    lastRuns.current = result;
    return result;
  }, [mode, shipInput, queueHold, composer?.hold, loadedHosts]);
  const lastCatchUp = useRef<CatchUpResult | null>(null);
  const catchUpResult = useMemo(() => {
    const result = catchupOn
      ? catchUpSections(catchup.baseline, catchUpInput, [queueHold], lastCatchUp.current)
      : null;
    lastCatchUp.current = result;
    return result;
  }, [catchupOn, catchup.baseline, catchUpInput, queueHold]);
  const catchUpRef = useRef(catchUpResult);
  catchUpRef.current = catchUpResult;

  // The first time Catch up shows without a baseline, once every online host's feed has loaded,
  // it writes one as Mark all seen does.
  useEffect(() => {
    if (
      !catchupOn ||
      !firstRunDue({
        doc: { status: catchup.status, baseline: catchup.read() },
        hosts: hostsRef.current,
        loaded: prStore.loaded,
      })
    )
      return;
    const next = markAllSeen(
      undefined,
      { ...catchUpInputRef.current, hosts: hostsRef.current.map((host) => host.serverId) },
      Date.now(),
    );
    catchup.write(next);
    setFirstRunAt(next.at);
  }, [catchupOn, catchup.status, catchup.baseline, catchup.read, catchup.write, hostStates, loadedHosts, prStore]);

  /** Mark all seen: the baseline moves to now, on the input the list was drawn from. */
  const markAllSeenNow = () => {
    const next = markAllSeen(
      catchup.read(),
      { ...catchUpInputRef.current, hosts: hostsRef.current.map((host) => host.serverId) },
      Date.now(),
    );
    catchup.write(next);
    setFirstRunAt(null);
    show({ message: "Baseline moved to now" });
  };

  /** Seen: records the row's current change signature, so it stays faded until that changes. */
  const markRowSeen = (workspaceKey: string) => {
    const baseline = catchup.read();
    const signatures = catchUpRef.current?.signatures;
    const signature = signatures?.get(workspaceKey);
    if (!baseline || !signatures || signature === undefined || signature === "[]") return;
    if (baseline.seen?.[workspaceKey] === signature) return;
    catchup.write(markSeen(baseline, workspaceKey, signature, new Set(signatures.keys())));
  };

  /**
   * Request rows answered from here and Ship's Answer reveal. The ref changes synchronously, so
   * two presses before a commit can't both call; the state re-renders.
   */
  const [answers, setAnswersState] = useState<Answers>(NO_ANSWERS);
  const answersRef = useRef(answers);
  const setAnswers = useCallback((next: Answers) => {
    if (next === answersRef.current) return;
    answersRef.current = next;
    setAnswersState(next);
  }, []);
  const answered = useMemo(() => heldWorkspaces(answers), [answers]);
  const lastInbox = useRef<InboxResult | null>(null);
  const inbox = useMemo(() => {
    const result = inboxOn
      ? inboxSections(
          {
            ...viewInput,
            prs: feed.prs,
            gits: feed.gits,
            health: feed.health,
            agents: agentDetails.agents,
            feed: agentFeed.error ? null : agentFeed.agents,
            ready: agentFeed.ready,
            answered,
          },
          lastInbox.current,
        )
      : null;
    lastInbox.current = result;
    return result;
  }, [
    inboxOn,
    viewInput,
    feed.prs,
    feed.gits,
    feed.health,
    agentDetails.agents,
    agentFeed.error,
    agentFeed.agents,
    agentFeed.ready,
    answered,
  ]);
  const sections =
    focus?.sections ??
    groups ??
    ship?.sections ??
    cleanup?.sections ??
    inbox?.sections ??
    runs?.sections ??
    catchUpResult?.sections ??
    NO_SECTIONS;
  const counts = useMemo(
    () =>
      prefs.folderStatus === "counts" && mode !== "open" && !queueMode
        ? statusCounts(tree, entities.workspaces, midnight)
        : null,
    [prefs.folderStatus, mode, queueMode, tree, entities.workspaces, midnight],
  );

  // ---------------------------------------------------------------- search

  const [query, setQuery] = useState("");
  // The terms decide the result, so a typed space doesn't re-render every row.
  const termsKey = searchTerms(query).join("\n");
  const terms = useMemo(() => (termsKey === "" ? [] : termsKey.split("\n")), [termsKey]);
  const searching = terms.length > 0;
  const agentTitles = useAgentTitles(searching);
  const prText = usePrSearchText(prStore, searching);
  const flatOnly = mode === "open" || queueMode;
  const search = useMemo(
    () => searchTree(flatOnly ? [] : modeTree, terms, agentTitles, prText),
    [flatOnly, modeTree, terms, agentTitles, prText],
  );
  const extraText = useMemo(
    () =>
      !searching
        ? undefined
        : mode === "ship"
          ? shipSearchText(feed.prs)
          : mode === "cleanup"
            ? cleanup?.searchText
            : mode === "inbox"
              ? inbox?.searchText
              : mode === "catchup"
                ? catchUpResult?.searchText
                : undefined,
    [mode, searching, feed.prs, cleanup?.searchText, inbox?.searchText, catchUpResult?.searchText],
  );
  const runsDone = runs?.done;
  const sectionSearch = useMemo(() => {
    const result = searchSections(sections, terms, agentTitles, index, prText, extraText, {
      wholeRuns: mode === "runs",
    });
    // Archive all takes only the rows a search leaves.
    if (mode === "cleanup" && result.expanded)
      return { ...result, sections: restrictArchiveAll(result.sections) };
    // A done worker that matches shows inside its open fold.
    if (runsDone && result.expanded)
      return {
        ...result,
        expanded: new Set([
          ...result.expanded,
          ...runsFoldsToOpen(result.sections, result.matches, runsDone),
        ]),
      };
    return result;
  }, [mode, sections, terms, agentTitles, index, prText, extraText, runsDone]);
  // Rows toggled while searching. They belong to one query and never reach the saved state.
  const [overrides, setOverrides] = useState<{
    terms: string;
    open: ReadonlyMap<string, boolean>;
  }>({ terms: "", open: NO_OVERRIDES });
  const searchOpen = overrides.terms === termsKey ? overrides.open : NO_OVERRIDES;
  // Forget them once the query changes, so retyping it later starts from the search expansion.
  useEffect(
    () =>
      setOverrides((previous) =>
        previous.terms === termsKey || previous.open.size === 0
          ? previous
          : { terms: termsKey, open: NO_OVERRIDES },
      ),
    [termsKey],
  );
  const searchExpanded = useMemo(() => {
    if (!search.expanded || !sectionSearch.expanded) return null;
    const union = new Set([...search.expanded, ...sectionSearch.expanded]);
    return withOverrides(union, searchOpen);
  }, [search.expanded, sectionSearch.expanded, searchOpen]);
  const visibleExpanded = searchExpanded ?? expanded;
  // A finished run's block starts collapsed, like the fixed default-collapsed headers.
  const finishedRuns = runs?.finished ?? NO_KEYS;
  const defaultCollapsed = useCallback(
    (key: string) => startsCollapsed(key) || finishedRuns.has(key),
    [finishedRuns],
  );
  // Section and group headers are open unless collapsed; tree rows are closed unless expanded.
  const isOpen = useCallback(
    (key: string) =>
      searchExpanded
        ? searchExpanded.has(key)
        : key.startsWith("section:")
          ? !headerCollapsed(key, collapsed, opened, defaultCollapsed(key))
          : expanded.has(key),
    [searchExpanded, collapsed, opened, expanded, defaultCollapsed],
  );
  const termsRef = useRef(termsKey);
  termsRef.current = termsKey;
  const override = useCallback((keys: readonly string[], open: boolean) => {
    const current = termsRef.current;
    setOverrides((previous) => {
      const next = new Map(previous.terms === current ? previous.open : NO_OVERRIDES);
      for (const key of keys) next.set(key, open);
      return { terms: current, open: next };
    });
  }, []);
  const setRowExpanded = useCallback(
    (key: string, open: boolean) => {
      if (termsRef.current !== "") override([key], open);
      else if (key.startsWith("section:")) setCollapsed(key, !open, defaultCollapsed(key));
      else setExpanded(key, open);
    },
    [setExpanded, setCollapsed, override, defaultCollapsed],
  );
  const expandRows = useCallback(
    (keys: readonly string[]) => {
      if (termsRef.current === "") expand(keys);
      else override(keys, true);
    },
    [expand, override],
  );

  const treeRows = useMemo(
    () => (flatOnly ? NO_ROWS : flattenTree(search.tree, visibleExpanded)),
    [flatOnly, search.tree, visibleExpanded],
  );
  const lastSectionRows = useRef<TreeRow[]>(NO_ROWS);
  // Before the git data arrives every Cleanup row would read "git status unknown".
  const cleanupLoading =
    mode === "cleanup" && !feedLoaded && feed.health.pr && feed.health.git;
  const sectionRows = useMemo(() => {
    const result =
      mode === "folders" || cleanupLoading
        ? NO_ROWS
        : runs
          ? flattenRuns(sectionSearch.sections, isOpen, runs, lastSectionRows.current)
          : flattenSections(sectionSearch.sections, isOpen, lastSectionRows.current);
    lastSectionRows.current = result;
    return result;
  }, [mode, cleanupLoading, runs, sectionSearch.sections, isOpen]);
  const rows = useMemo(() => [...sectionRows, ...treeRows], [sectionRows, treeRows]);
  const nodeRows = useMemo(
    () => rows.filter((row): row is NodeRow => row.kind !== "empty"),
    [rows],
  );
  const matches = useMemo(
    () =>
      sectionSearch.matches.size === 0
        ? search.matches
        : new Set([...search.matches, ...sectionSearch.matches]),
    [search.matches, sectionSearch.matches],
  );
  const rowByKey = useMemo(() => new Map(nodeRows.map((row) => [row.key, row])), [nodeRows]);
  const { toast, show, hide, dismissUndo } = useViewToast();

  const [menu, setMenu] = useState<{ key: string; anchor: Anchor | null; keyboard: boolean } | null>(
    null,
  );
  const [picker, setPicker] = useState<Picker | null>(null);
  /** The label picker's changes its workspace's live labels don't show yet. */
  const [pendingLabels, setPendingLabels] = useState<PendingLabels>(NO_PENDING_LABELS);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [keyboardActive, setKeyboardActive] = useState(false);
  const keyboardRef = useRef(keyboardActive);
  keyboardRef.current = keyboardActive;
  const [drag, setDrag] = useState<{ subject: DragSubject; key: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ target: string; verdict: DropVerdict } | null>(
    null,
  );
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);
  /** Workspaces whose row action is running: spinner, buttons disabled. */
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());
  /** The view switcher or Display menu. */
  const [choice, setChoice] = useState<{
    kind: "mode" | "display";
    anchor: Anchor | null;
    keyboard: boolean;
  } | null>(null);
  /** The row Show in folders just revealed. */
  const [flash, setFlash] = useState<string | null>(null);

  const root = useRef<View | null>(null);
  const toolbar = useRef<View | null>(null);
  const searchInput = useRef<NativeTextInput | null>(null);
  const endArea = useRef<View | null>(null);
  const scroll = useRef<NativeScrollView | null>(null);
  const list = useRef<View | null>(null);
  const modeButton = useRef<View | null>(null);
  const displayButton = useRef<View | null>(null);
  const nodes = useRef(new Map<string, View | null>());
  const dragRef = useRef<{ subject: DragSubject; key: string } | null>(null);
  const dismissed = useRef<{ key: string; at: number } | null>(null);
  const keyboardMenuAt = useRef(0);
  const pendingFocus = useRef<string | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const isSelected = (row: NodeRow) =>
    row.kind === "workspace" && row.node.workspaceKey === activeKey;
  const selectedKey = nodeRows.find(isSelected)?.key ?? null;
  const dragEnabled = isWeb && !compact && editable && edit === null && !flatOnly;

  // ---------------------------------------------------------------- focus

  const pointerDownAt = useRef(0);
  const programmaticFocus = useRef(false);
  // The focus ring shows from Tab or arrow keys until the next pointer press.
  useEffect(
    () =>
      watchPointerDown(() => {
        pointerDownAt.current = Date.now();
        setKeyboardActive(false);
      }),
    [],
  );

  const focusRow = useCallback((key: string) => {
    setFocusedKey(key);
    programmaticFocus.current = true;
    try {
      focusNode(nodes.current.get(`focus:${key}`));
    } finally {
      programmaticFocus.current = false;
    }
  }, []);

  const rowByKeyRef = useRef(rowByKey);
  rowByKeyRef.current = rowByKey;
  const flushFocus = useCallback(() => {
    const key = pendingFocus.current;
    if (key === null || !rowByKeyRef.current.has(key)) return;
    pendingFocus.current = null;
    focusRow(key);
  }, [focusRow]);
  /** Focuses a row now if it is rendered, else as soon as it appears. */
  const focusSoon = useCallback(
    (key: string) => {
      pendingFocus.current = key;
      setTimeout(flushFocus, 0);
    },
    [flushFocus],
  );
  useEffect(flushFocus, [rowByKey, flushFocus]);

  // ---------------------------------------------------------------- layout ops

  const restore = useCallback(
    async (before: Layout, after: Layout) => {
      const result = await run({ type: "restore", layout: before, expected: after });
      if (!result.ok) show({ message: result.error, error: true });
    },
    [run, show],
  );

  const runLayout = useCallback(
    async (op: LayoutOp, done?: { message: string; undo: boolean }): Promise<boolean> => {
      const result = await run(op);
      if (!result.ok) {
        show({ message: result.error, error: true });
        return false;
      }
      // An older Undo would restore over this change.
      if (!done?.undo) dismissUndo();
      if (done)
        show({
          message: done.message,
          undo: done.undo ? () => void restore(result.before, result.after) : undefined,
        });
      return true;
    },
    [run, show, dismissUndo, restore],
  );

  /** Expands a folder and every folder above it. */
  const reveal = useCallback(
    (folderId: string | null) => {
      const keys: string[] = [];
      const seen = new Set<string>();
      let current = folderId;
      while (current !== null && !seen.has(current)) {
        seen.add(current);
        keys.push(rowKey("folder", current));
        current = layoutRef.current.folders.find((folder) => folder.id === current)?.parentId ?? null;
      }
      if (keys.length > 0) expandRows(keys);
    },
    [expandRows],
  );

  const moveTo = useCallback(
    async (subject: MoveSubject, folderId: string | null) => {
      const target =
        folderId === null
          ? "the top level"
          : quoted(layoutRef.current.folders.find((folder) => folder.id === folderId)?.name ?? "");
      const op: LayoutOp =
        subject.kind === "folder"
          ? { type: "moveFolder", folderId: subject.id, parentId: folderId }
          : { type: "placeProject", projectKey: subject.key, folderId };
      const ok = await runLayout(op, {
        message: `Moved ${quoted(subject.name)} to ${target}`,
        undo: true,
      });
      if (!ok) return;
      reveal(folderId);
      focusSoon(
        subject.kind === "folder" ? rowKey("folder", subject.id) : rowKey("project", subject.key),
      );
    },
    [runLayout, reveal, focusSoon],
  );

  const moveSubjectOf = useCallback(
    (subject: DragSubject): MoveSubject | null => {
      if (subject.kind === "folder") {
        const folder = layoutRef.current.folders.find((item) => item.id === subject.id);
        return folder ? { kind: "folder", id: folder.id, name: folder.name } : null;
      }
      const project = entities.projects.find((item) => item.key === subject.key);
      return project
        ? { kind: "project", key: project.key, name: project.name, folderId: subject.folderId }
        : null;
    },
    [entities.projects],
  );

  // ---------------------------------------------------------------- workspace actions

  const workspaceAction = useCallback(
    async (
      workspaceKey: string,
      failure: string,
      act: (handle: ReturnType<typeof paseo.workspaces.ref>) => Promise<unknown>,
    ) => {
      const ref = entities.workspaceRefs.get(workspaceKey);
      if (!ref) return;
      try {
        await act(paseo.workspaces.ref(ref));
      } catch (error) {
        show({ message: `${failure}: ${message(error)}`, error: true });
      }
    },
    [entities.workspaceRefs, paseo, show],
  );

  // ---------------------------------------------------------------- labels

  const labelTarget = picker?.kind === "labels" ? picker : null;
  const labelWorkspace = labelTarget ? allWorkspaceByKey.get(labelTarget.workspaceKey) : undefined;
  const labelHost = labelTarget ? allEntities.workspaceRefs.get(labelTarget.workspaceKey)?.hostId : undefined;
  const liveLabels = useMemo<LabelChoice[]>(() => {
    if (!labelWorkspace || labelHost === undefined) return [];
    const onHost = allEntities.workspaces
      .filter(
        (workspace) =>
          workspace.key !== labelWorkspace.key &&
          allEntities.workspaceRefs.get(workspace.key)?.hostId === labelHost,
      )
      .map((workspace) => workspace.labels);
    return labelChoices({ assigned: labelWorkspace.labels, onHost });
  }, [labelWorkspace, labelHost, allEntities]);
  const assignedRef = useRef<readonly string[]>([]);
  assignedRef.current = labelWorkspace?.labels ?? [];
  const labelRows = useMemo(
    () =>
      withPending(
        liveLabels,
        labelWorkspace && pendingLabels.workspaceKey === labelWorkspace.key
          ? unsettled(pendingLabels.changes, labelWorkspace.labels)
          : NO_PENDING_LABELS.changes,
      ),
    [liveLabels, pendingLabels, labelWorkspace],
  );
  // Archived while its labels were open.
  const labelsGone = labelTarget !== null && labelWorkspace === undefined;
  useEffect(() => {
    if (labelsGone) setPicker(null);
  }, [labelsGone]);

  const setLabel = useCallback(
    (workspaceKey: string, choice: LabelChoice) => {
      const ref = allEntities.workspaceRefs.get(workspaceKey);
      if (!ref) return;
      const key = labelKey(choice.name);
      const assigned = !choice.assigned;
      setPendingLabels((current) =>
        requested(current, workspaceKey, { name: choice.name, assigned }, assignedRef.current),
      );
      paseo.workspaces
        .ref(ref)
        .setLabel(choice.name, { assigned })
        .then(
          () => setPendingLabels((current) => landed(current, workspaceKey, key)),
          (error: unknown) => {
            setPendingLabels((current) => failed(current, workspaceKey, key));
            show({
              message: `Couldn't ${assigned ? "add" : "remove"} ${quoted(choice.name)}: ${message(error)}`,
              error: true,
            });
          },
        );
    },
    [allEntities.workspaceRefs, paseo, show],
  );

  /** Called straight from the press, so the browser allows the new tab. */
  const openPr = useCallback(
    (url: string) => {
      const failed = (error: unknown) =>
        show({ message: `Couldn't open the pull request: ${message(error)}`, error: true });
      try {
        openExternalUrl(url).catch(failed);
      } catch (error) {
        failed(error);
      }
    },
    [show],
  );

  const markBusy = useCallback((workspaceKey: string, value: boolean) => {
    setBusy((current) => {
      if (current.has(workspaceKey) === value) return current;
      const next = new Set(current);
      if (value) next.add(workspaceKey);
      else next.delete(workspaceKey);
      return next;
    });
  }, []);

  /** Archives a workspace; its composer closes and its row shows a spinner meanwhile. */
  const archiveWorkspace = useCallback(
    async (workspaceKey: string) => {
      setComposer((current) => (current?.workspaceKey === workspaceKey ? null : current));
      if (draft.current?.workspaceKey === workspaceKey) draft.current = null;
      markBusy(workspaceKey, true);
      await workspaceAction(workspaceKey, "Couldn't archive", async (handle) => {
        // archive() reports a refusal in `error` instead of throwing.
        const result = await handle.archive();
        if (result.error) throw new Error(result.error);
      });
      markBusy(workspaceKey, false);
    },
    [markBusy, workspaceAction],
  );

  /**
   * Kills a workspace's terminals one by one; listed ones by ref, script ones by id. Targets are
   * re-resolved first: one already gone counts as killed.
   */
  const killTerminals = useCallback(
    async (workspaceKey: string, targets: readonly KillTarget[]) => {
      const hostId = entities.workspaceRefs.get(workspaceKey)?.hostId;
      if (hostId === undefined) {
        show(killUnavailableToast());
        return;
      }
      const { live, gone } = liveKillTargets(workspaceKey, targets, liveInput());
      const refs = terminals.data.refs;
      markBusy(workspaceKey, true);
      const outcome = await runKills(
        live,
        async (target) => {
          const ref = target.terminalKey === null ? undefined : refs.get(target.terminalKey);
          if (ref) await paseo.terminals.ref(ref).kill();
          else await getPaseoClient(hostId).terminals.ref(target.terminalId).kill();
        },
        gone,
      );
      markBusy(workspaceKey, false);
      show(killToast(outcome));
    },
    [entities.workspaceRefs, terminals.data.refs, markBusy, paseo, show, liveInput],
  );

  /**
   * Archive all: the list is fixed when the dialog opens. On confirm each workspace is
   * re-checked against Safe to archive on current data and skipped if it no longer passes.
   */
  const confirmArchiveAll = (headerKey: string, workspaceKeys: readonly string[]) => {
    const targets = workspaceKeys.flatMap((key) => {
      const info = workspaceByKey.get(key);
      return info ? [{ key, name: titleOf(info) }] : [];
    });
    if (targets.length === 0) return;
    setConfirm({
      confirmation: archiveAllConfirmation(targets.map((target) => target.name)),
      key: headerKey,
      keyboard: false,
      focusAfter: null,
      run: () => {
        void (async () => {
          markBusy(headerKey, true);
          setBulkRuns((count) => count + 1);
          let outcome: BulkOutcome;
          try {
            outcome = await runBulkArchive(targets, {
              stopped: () => !mounted.current,
              stillSafe: (key) => currentCleanupSection(key, liveInput()) === "safe",
              archive: async (key) => {
                const ref = entities.workspaceRefs.get(key);
                if (!ref) return { error: "the workspace isn’t available any more" };
                markBusy(key, true);
                try {
                  return await paseo.workspaces.ref(ref).archive();
                } finally {
                  markBusy(key, false);
                }
              },
            });
          } finally {
            setBulkRuns((count) => count - 1);
            markBusy(headerKey, false);
          }
          // After an unmount the toast has nowhere to show; the loop has already stopped.
          show(bulkArchiveToast(outcome));
        })();
      },
    });
  };

  /**
   * Archive run: the plan is made on current data when the dialog opens, members that are pinned,
   * main checkouts or hold work kept back. On confirm each target is re-checked when its turn comes, workers
   * below their coordinators first and the run last.
   */
  const confirmArchiveRun = (rowKey: string, rootKey: string) => {
    const info = workspaceByKey.get(rootKey);
    const data = liveInput();
    const run = findRun(rootKey, data);
    const plan = run && runArchivePlan(run, data);
    if (!plan || plan.targets.length === 0) {
      show(archiveSkippedToast(info ? titleOf(info) : "the run"));
      return;
    }
    setConfirm({
      confirmation: archiveRunConfirmation(plan),
      key: rowKey,
      keyboard: false,
      focusAfter: null,
      run: () => {
        void (async () => {
          markBusy(rootKey, true);
          setBulkRuns((count) => count + 1);
          let outcome: BulkOutcome;
          try {
            outcome = await runBulkArchive(plan.targets, {
              stopped: () => !mounted.current,
              stillSafe: (key) => runArchiveStillOk(key, rootKey, liveInput()),
              archive: async (key) => {
                const ref = entities.workspaceRefs.get(key);
                if (!ref) return { error: "the workspace isn’t available any more" };
                markBusy(key, true);
                try {
                  return await paseo.workspaces.ref(ref).archive();
                } finally {
                  markBusy(key, false);
                }
              },
            });
          } finally {
            setBulkRuns((count) => count - 1);
            markBusy(rootKey, false);
          }
          show(bulkArchiveToast(outcome));
        })();
      },
    });
  };

  // ---------------------------------------------------------------- menus

  const menuRef = useRef(menu);
  menuRef.current = menu;

  /** Keyboard users get focus back on the row once its menu goes away. */
  const refocus = useCallback(
    (key: string) => {
      setTimeout(() => focusRow(key), 0);
    },
    [focusRow],
  );

  const closeMenu = useCallback(() => {
    const current = menuRef.current;
    if (!current) return;
    dismissed.current = { key: current.key, at: Date.now() };
    setMenu(null);
    if (current.keyboard) refocus(current.key);
  }, [refocus]);
  const pickerRef = useRef(picker);
  pickerRef.current = picker;
  const closePicker = useCallback(() => {
    const current = pickerRef.current;
    if (!current) return;
    setPicker(null);
    if (current.kind === "labels") {
      if (current.keyboard || keyboardRef.current) refocus(current.key);
      return;
    }
    if (keyboardRef.current)
      refocus(
        current.subject.kind === "folder"
          ? rowKey("folder", current.subject.id)
          : rowKey("project", current.subject.key),
      );
  }, [refocus]);

  const toLocal = useCallback((place: (origin: { x: number; y: number }) => void) => {
    const node = root.current;
    if (!node) return;
    node.measureInWindow((x, y) => place({ x, y }));
  }, []);

  const rowAnchor = useCallback(
    (key: string, place: (anchor: Anchor) => void, offset = { x: 32, y: 0 }) => {
      const node = nodes.current.get(key);
      if (!node) {
        place({ kind: "point", x: 40, y: 40 });
        return;
      }
      node.measureInWindow((x, y, _width, height) =>
        toLocal((origin) =>
          place({ kind: "point", x: x - origin.x + offset.x, y: y - origin.y + height + offset.y }),
        ),
      );
    },
    [toLocal],
  );

  const openMenuForKeyboard = useCallback(
    (row: NodeRow) => {
      if (inert(row)) return;
      keyboardMenuAt.current = Date.now();
      setPicker(null);
      if (touch) {
        setMenu({ key: row.key, anchor: null, keyboard: true });
        return;
      }
      rowAnchor(row.key, (anchor) => setMenu({ key: row.key, anchor, keyboard: true }));
    },
    [touch, rowAnchor],
  );

  const openPicker = useCallback(
    (row: NodeRow) => {
      let subject: MoveSubject;
      if (row.kind === "folder") subject = { kind: "folder", id: row.node.id, name: row.node.name };
      else if (row.kind === "project")
        subject = {
          kind: "project",
          key: row.node.projectKey,
          name: row.node.name,
          folderId: row.node.folderId,
        };
      else return;
      if (touch) {
        setPicker({ kind: "move", subject, anchor: null });
        return;
      }
      rowAnchor(row.key, (anchor) => setPicker({ kind: "move", subject, anchor }), { x: 36, y: 2 });
    },
    [touch, rowAnchor],
  );

  const openLabels = useCallback(
    (row: NodeRow, keyboard: boolean) => {
      if (row.kind !== "workspace") return;
      const base = {
        kind: "labels" as const,
        workspaceKey: row.node.workspaceKey,
        key: row.key,
        name: row.node.title,
        keyboard,
      };
      const workspaceKey = row.node.workspaceKey;
      // Reopened on the same workspace: its changes still in flight keep showing.
      setPendingLabels((current) =>
        current.workspaceKey === workspaceKey ? current : pendingFor(workspaceKey),
      );
      if (touch) {
        setPicker({ ...base, anchor: null });
        return;
      }
      rowAnchor(row.key, (anchor) => setPicker({ ...base, anchor }), { x: 36, y: 2 });
    },
    [touch, rowAnchor],
  );

  // ---------------------------------------------------------------- modes and Show in folders

  const modeRef = useRef(mode);
  modeRef.current = mode;
  const modeTreeRef = useRef(modeTree);
  modeTreeRef.current = modeTree;
  const pendingScroll = useRef<string | null>(null);

  const switchMode = useCallback(
    (next: ViewPrefs["mode"]) => {
      setMenu(null);
      setPicker(null);
      setEdit(null);
      setComposer(null);
      draft.current = null;
      setFocusedKey(null);
      setAnswers(dropReveal(answersRef.current));
      setPrefs({ mode: next });
    },
    [setPrefs, setAnswers],
  );

  /** Native ScrollViews don't follow focus; scroll the row into view ourselves. */
  const scrollToRow = useCallback((key: string) => {
    if (isWeb) return;
    const node = nodes.current.get(key);
    const container = list.current;
    if (!node || !container) return;
    node.measureLayout(
      container,
      (_x, y) => scroll.current?.scrollTo({ y: Math.max(0, y - 48), animated: true }),
      () => {},
    );
  }, []);

  useEffect(() => {
    const key = pendingScroll.current;
    if (key === null || !rowByKey.has(key)) return;
    const timer = setTimeout(() => {
      pendingScroll.current = null;
      scrollToRow(key);
    }, 0);
    return () => clearTimeout(timer);
  }, [rowByKey, scrollToRow]);

  const workspaceByKeyRef = useRef(workspaceByKey);
  workspaceByKeyRef.current = workspaceByKey;
  const feedLookup = useMemo<FeedLookup>(
    () => ({
      hasRequest: (agentKey, requestId) => agentStore.hasRequest(agentKey, requestId),
      indicator: (workspaceKey) => workspaceByKeyRef.current.get(workspaceKey)?.indicator ?? null,
    }),
    [agentStore],
  );
  // Leaving Inbox forgets its answers and the reveal, and their timers with them.
  useEffect(() => {
    if (!inboxOn) setAnswers(leaveInbox(answersRef.current));
  }, [inboxOn, setAnswers]);
  // Answered rows clear once the feed catches up, or time out; the reveal expires.
  useEffect(() => {
    if (!inboxOn) return;
    const run = () => {
      const result = settle(answersRef.current, feedLookup, Date.now());
      setAnswers(result.answers);
      if (result.timedOut.length > 0) show({ message: CONFIRM_TOAST, error: true });
    };
    run();
    const at = nextCheck(answersRef.current);
    if (at === null) return;
    const timer = setTimeout(run, Math.max(0, at - Date.now()));
    return () => clearTimeout(timer);
  }, [inboxOn, answers, agentFeed.agents, entities.workspaces, feedLookup, setAnswers, show]);
  const dropAnswerReveal = useCallback(
    () => setAnswers(dropReveal(answersRef.current)),
    [setAnswers],
  );

  useEffect(() => {
    if (flash === null) return;
    const timer = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(timer);
  }, [flash]);

  /**
   * Expands the folder tree down to a workspace, then scrolls to and focuses its row. Focus
   * stays in Focus mode when the row is in its tree; All open, or a row Hide removed, switches
   * to Folders. The search clears so the row is there.
   */
  const showInFolders = useCallback(
    (workspaceKey: string) => {
      const path = revealPath(treeRef.current, workspaceKey);
      if (!path) {
        show({ message: "This workspace isn't in the folder tree", error: true });
        return;
      }
      setQuery("");
      const inThisTree =
        modeRef.current === "folders" ||
        (modeRef.current === "focus" && revealPath(modeTreeRef.current, workspaceKey) !== null);
      if (!inThisTree) switchMode("folders");
      expand(path.expand);
      setFlash(path.target);
      pendingScroll.current = path.target;
      focusSoon(path.target);
    },
    [show, switchMode, expand, focusSoon],
  );

  /** Command Center's Move project to folder…: the picker as a sheet, since no row anchors it. */
  const moveProjectFromCommand = useCallback(
    (projectKey: string, name: string) => {
      if (!editable) {
        show({ message: "Folders can't be changed until they load", error: true });
        return;
      }
      if (confirm || edit || composer) {
        show({ message: "Finish what's open in the sidebar first", error: true });
        return;
      }
      setMenu(null);
      setChoice(null);
      setPicker({
        kind: "move",
        subject: { kind: "project", key: projectKey, name, folderId: index.folderOf.get(projectKey) ?? null },
        anchor: null,
      });
    },
    [editable, confirm, edit, composer, index, show],
  );

  // A Command Center command, until its workspace or project is in the tree: hosts load one by
  // one, and a command held while the view was away arrives as it mounts.
  const [heldCommand, setHeldCommand] = useState<{ command: ViewCommand; at: number } | null>(null);
  const [commandTick, setCommandTick] = useState(0);
  useEffect(() => {
    if (!viewReady) return;
    return viewCommands.listen((command) => setHeldCommand({ command, at: Date.now() }));
  }, [viewReady]);
  useEffect(() => {
    if (!heldCommand) return;
    const { command, at } = heldCommand;
    if (
      command.type === "showInFolders" &&
      !workspaceByKey.has(command.workspaceKey) &&
      allWorkspaceByKey.get(command.workspaceKey)?.background
    ) {
      setHeldCommand(null);
      show({
        message: "It's a background workspace. Display → Background workspaces → Show lists it.",
        error: true,
      });
      return;
    }
    const projectName =
      command.type === "moveProject" ? index.projectName.get(command.projectKey) : undefined;
    // A move also waits for the folders themselves to load.
    const found =
      command.type === "showInFolders"
        ? revealPath(tree, command.workspaceKey) !== null
        : projectName !== undefined && editable;
    const waited = Date.now() - at;
    const step = commandStep({ found, waitedMs: waited });
    if (step === "wait") {
      const timer = setTimeout(() => setCommandTick((tick) => tick + 1), COMMAND_WAIT_MS - waited);
      return () => clearTimeout(timer);
    }
    setHeldCommand(null);
    if (step === "give up")
      show({
        message:
          command.type === "showInFolders"
            ? "This workspace isn't in the folder tree"
            : "This project isn't in the folder tree",
        error: true,
      });
    else if (command.type === "showInFolders") showInFolders(command.workspaceKey);
    else if (projectName !== undefined) moveProjectFromCommand(command.projectKey, projectName);
  }, [
    heldCommand,
    commandTick,
    tree,
    index,
    workspaceByKey,
    allWorkspaceByKey,
    editable,
    showInFolders,
    moveProjectFromCommand,
    show,
  ]);

  /** Ship's Answer: Inbox, Requests open, that workspace's first request row revealed. */
  const answerInInbox = useCallback(
    (workspaceKey: string) => {
      setQuery("");
      for (const id of ["requests", "chat", "needs"] as const) {
        const key = inboxSectionKey(id);
        if (headerCollapsed(key, collapsed, opened)) setCollapsed(key, false);
      }
      switchMode("inbox");
      setAnswers(armReveal(answersRef.current, workspaceKey, Date.now()));
    },
    [collapsed, opened, setCollapsed, switchMode, setAnswers],
  );
  const answerReveal = answers.reveal?.workspaceKey ?? null;
  useEffect(() => {
    if (answerReveal === null) return;
    // Left Inbox before its rows arrived.
    if (mode !== "inbox") {
      dropAnswerReveal();
      return;
    }
    if (!inbox || inbox.loading) return;
    dropAnswerReveal();
    const target = answerTarget(inbox.sections, answerReveal);
    if (target === null) return;
    setFlash(target);
    pendingScroll.current = target;
    focusSoon(target);
  }, [answerReveal, mode, inbox, focusSoon, dropAnswerReveal]);

  // ---------------------------------------------------------------- view switcher and Display

  const choiceRef = useRef(choice);
  choiceRef.current = choice;
  const choiceDismissed = useRef<{ kind: "mode" | "display"; at: number } | null>(null);
  const closeChoice = useCallback((dismissed: boolean) => {
    const current = choiceRef.current;
    if (!current) return;
    if (dismissed) choiceDismissed.current = { kind: current.kind, at: Date.now() };
    setChoice(null);
    if (current.keyboard)
      setTimeout(
        () => focusNode(current.kind === "mode" ? modeButton.current : displayButton.current),
        0,
      );
  }, []);
  const openChoice = useCallback(
    (kind: "mode" | "display", button: View | null) => {
      const last = choiceDismissed.current;
      // The press that closed this menu shouldn't reopen it.
      if (last && last.kind === kind && Date.now() - last.at < 300) return;
      if (choiceRef.current?.kind === kind) {
        setChoice(null);
        return;
      }
      setMenu(null);
      setPicker(null);
      // Enter or Space on the focused button; a click lands right after its pointer press.
      const keyboard = isWeb && Date.now() - pointerDownAt.current > POINTER_FOCUS_MS;
      if (touch || !button) {
        setChoice({ kind, anchor: null, keyboard });
        return;
      }
      button.measureInWindow((x, y, width, height) =>
        toLocal((origin) =>
          setChoice({
            kind,
            anchor: { kind: "rect", x: x - origin.x, y: y - origin.y, width, height },
            keyboard,
          }),
        ),
      );
    },
    [touch, toLocal],
  );

  const select = useCallback(
    (row: NodeRow, action: MenuAction) => {
      const opened = menuRef.current;
      setMenu(null);
      // These move focus to a field, picker or dialog of their own.
      const opensEditor =
        action === "showInFolders" ||
        action === "rename" ||
        action === "move" ||
        action === "newSubfolder" ||
        action === "delete" ||
        action === "labels" ||
        action === "archive";
      const keyboard = opened?.keyboard ?? false;
      if (opened?.keyboard && !opensEditor) refocus(row.key);
      // On touch the menu is a sheet; let it finish closing before a field takes focus or the
      // next sheet presents.
      const next = (start: () => void) => {
        if (touch) setTimeout(start, SHEET_CLOSE_MS);
        else start();
      };
      switch (row.kind) {
        case "folder": {
          const folder = row.node;
          if (action === "newSubfolder") {
            reveal(folder.id);
            next(() => setEdit({ kind: "new", parentId: folder.id }));
          } else if (action === "rename")
            next(() =>
              setEdit({ kind: "folder", key: row.key, folderId: folder.id, initial: folder.name }),
            );
          else if (action === "move") next(() => openPicker(row));
          else if (action === "pin")
            void runLayout({ type: "pinFolder", folderId: folder.id, pinned: !folder.pinned });
          else if (action === "delete") {
            const parentName = parentFolderName(layoutRef.current, folder.id);
            // The row may be filtered by search; count what the folder really holds.
            const counts = directContents(treeRef.current, folder.id);
            const target = parentName === TOP_LEVEL ? "the top level" : quoted(parentName);
            const contents =
              counts.subfolders + counts.projects > 0 ? ` Contents moved up to ${target}.` : "";
            next(() =>
              setConfirm({
                confirmation: deleteFolderConfirmation({ name: folder.name, ...counts, parentName }),
                key: row.key,
                keyboard,
                focusAfter: folder.parentId === null ? null : rowKey("folder", folder.parentId),
                run: () =>
                  void runLayout(
                    { type: "deleteFolder", folderId: folder.id },
                    { message: `Deleted ${quoted(folder.name)}.${contents}`, undo: true },
                  ),
              }),
            );
          }
          return;
        }
        case "project": {
          const project = row.node;
          if (action === "newWorkspace") {
            const ref = entities.projectRefs.get(project.projectKey);
            if (ref) navigation.openProject(ref);
          } else if (action === "move") next(() => openPicker(row));
          else if (action === "removeFromFolder")
            void moveTo(
              { kind: "project", key: project.projectKey, name: project.name, folderId: project.folderId },
              null,
            );
          return;
        }
        case "workspace": {
          const workspace = row.node;
          if (action === "rename")
            next(() =>
              setEdit({
                kind: "workspace",
                key: row.key,
                workspaceKey: workspace.workspaceKey,
                initial: workspace.title,
              }),
            );
          else if (action === "pin")
            void workspaceAction(workspace.workspaceKey, "Couldn't change the pin", (handle) =>
              handle.setPinned(!workspace.pinned),
            );
          else if (action === "showInFolders")
            next(() => showInFolders(workspace.workspaceKey));
          else if (action === "openPr") {
            const pr = prStore.pr(workspace.workspaceKey);
            if (pr) openPr(pr.url);
          }
          else if (action === "labels") next(() => openLabels(row, keyboard));
          else if (action === "copyBranch" && workspace.branch) {
            const branch = workspace.branch;
            copyText(branch).then(
              () => show({ message: `Copied ${branch}` }),
              (error: unknown) =>
                show({ message: `Couldn't copy the branch: ${message(error)}`, error: true }),
            );
          } else if (action === "copyPath") {
            const directory = allWorkspaceByKey.get(workspace.workspaceKey)?.directory;
            if (directory)
              copyText(directory).then(
                () => show({ message: `Copied ${directory}` }),
                (error: unknown) =>
                  show({ message: `Couldn't copy the path: ${message(error)}`, error: true }),
              );
          } else if (action === "archive") {
            // Queue rows know what archiving would lose, or warn that they don't, and re-check
            // it at confirm.
            const risk = queueMode ? shownRisk(workspace.queue?.risk ?? null) : null;
            next(() =>
              setConfirm({
                confirmation: archiveConfirmationFor(workspace.title, risk),
                key: row.key,
                keyboard,
                focusAfter: row.parentKey,
                run: () => {
                  const press: ArchivePress | null = risk && { from: "menu", shown: risk };
                  if (press && !archivePressOk(press, workspace.workspaceKey, liveInput())) {
                    show(archiveSkippedToast(workspace.title));
                    return;
                  }
                  void archiveWorkspace(workspace.workspaceKey);
                },
              }),
            );
          }
          return;
        }
        case "section": {
          const header = row.node;
          if (action === "toggleSection") setRowExpanded(row.key, !row.expanded);
          else if (action === "newWorkspace" && header.projectKey !== null) {
            const ref = entities.projectRefs.get(header.projectKey);
            if (ref) navigation.openProject(ref);
          }
          return;
        }
      }
    },
    [
      touch,
      setRowExpanded,
      showInFolders,
      entities.projectRefs,
      moveTo,
      navigation,
      openPicker,
      openLabels,
      allWorkspaceByKey,
      openPr,
      prStore,
      refocus,
      reveal,
      runLayout,
      show,
      workspaceAction,
      archiveWorkspace,
      queueMode,
      liveInput,
    ],
  );

  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const closeConfirm = useCallback(
    (confirmed: boolean) => {
      const current = confirmRef.current;
      if (!current) return;
      setConfirm(null);
      if (confirmed) current.run();
      if (!current.keyboard) return;
      if (!confirmed) refocus(current.key);
      else if (current.focusAfter !== null) focusSoon(current.focusAfter);
    },
    [refocus, focusSoon],
  );

  // ---------------------------------------------------------------- inline edits

  const saveEdit = useCallback(
    async (current: Edit, name: string, fromBlur: boolean) => {
      setEdit(null);
      let focus: string | null = null;
      if (current.kind === "new") {
        const id = newFolderId();
        const ok = await runLayout({ type: "createFolder", id, name, parentId: current.parentId });
        if (ok) focus = rowKey("folder", id);
      } else if (current.kind === "folder") {
        await runLayout({ type: "renameFolder", folderId: current.folderId, name });
        focus = current.key;
      } else {
        await workspaceAction(current.workspaceKey, "Couldn't rename", (handle) =>
          handle.setTitle(name),
        );
        focus = current.key;
      }
      if (focus && !fromBlur) focusSoon(focus);
    },
    [runLayout, workspaceAction, focusSoon],
  );

  const editRef = useRef(edit);
  editRef.current = edit;

  // A menu or edit whose row went away would otherwise block keyboard nav and drag for good.
  useEffect(() => {
    const stale = staleOpen(rowByKey, menu?.key ?? null, edit);
    if (stale.menu) setMenu(null);
    if (stale.edit) setEdit(null);
  }, [rowByKey, menu, edit]);
  const cancelEdit = useCallback((fromBlur: boolean) => {
    const current = editRef.current;
    setEdit(null);
    if (fromBlur) return;
    if (current && current.kind !== "new") focusSoon(current.key);
    else if (current?.parentId) focusSoon(rowKey("folder", current.parentId));
  }, [focusSoon]);

  // ---------------------------------------------------------------- keyboard

  const onKey = useCallback(
    (event: KeyInput) => {
      if (edit || menu || picker || confirm || composer) return;
      const key = focusedKey;
      const row = key ? rowByKey.get(key) : undefined;
      if (event.key === "ArrowUp" && key !== null && key === nodeRows[0]?.key) {
        event.preventDefault();
        searchInput.current?.focus();
        return;
      }
      if (NAV_KEYS.has(event.key)) {
        event.preventDefault();
        setKeyboardActive(true);
        const action = navigate(nodeRows, key, event.key as NavKey);
        if (action?.type === "focus") focusRow(action.key);
        else if (action?.type === "toggle") setRowExpanded(action.key, action.expanded);
        return;
      }
      if (!row) return;
      if (event.key === "F2" && editable && !inert(row) && (row.kind === "folder" || row.kind === "workspace")) {
        event.preventDefault();
        select(row, "rename");
      } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
        event.preventDefault();
        setKeyboardActive(true);
        openMenuForKeyboard(row);
      }
    },
    [
      edit,
      menu,
      picker,
      confirm,
      composer,
      focusedKey,
      rowByKey,
      nodeRows,
      focusRow,
      setRowExpanded,
      editable,
      select,
      openMenuForKeyboard,
    ],
  );

  // ---------------------------------------------------------------- row environment

  /**
   * Opens a workspace, holding its rows as they are now, before opening reads it. In Catch up,
   * opening a row marks it seen.
   */
  const openWorkspace = (workspaceKey: string) => {
    const ref = entities.workspaceRefs.get(workspaceKey);
    if (!ref) return;
    if (mode === "catchup") markRowSeen(workspaceKey);
    const info = workspaceByKey.get(workspaceKey);
    if (workspaceKey !== activeKey && info)
      setHeld((current) => ({
        ...current,
        hold: captureHold(info, midnight),
        queue: captureQueueHold(info),
      }));
    navigation.openWorkspace(ref);
  };

  /** Opens an agent; without its ref, its workspace. */
  const openAgent = (agentKey: string, workspaceKey: string) => {
    const ref = agentDetails.refs.get(agentKey);
    if (ref) navigation.openAgent(ref);
    else openWorkspace(workspaceKey);
  };

  /**
   * Answers a request on an explicit press only. One the feed no longer lists gets no call; a
   * failure re-enables the buttons.
   */
  const respond = (
    rowKey: string,
    workspaceKey: string,
    action: Extract<QueueAction, { id: "respond" }>,
    index: number,
  ) => {
    const pressed = press(
      answersRef.current,
      rowKey,
      { agentKey: action.agentKey, requestId: action.requestId, workspaceKey, index },
      feedLookup,
    );
    if (pressed.outcome === "busy") return;
    if (pressed.outcome === "gone") {
      show({ message: "Already answered" });
      return;
    }
    const ref = agentDetails.refs.get(action.agentKey);
    if (!ref) {
      show({ message: "Couldn’t answer: the agent isn’t available any more", error: true });
      return;
    }
    setAnswers(pressed.answers);
    let call: Promise<void>;
    try {
      call = paseo.agents
        .ref(ref)
        .respondToPermission({ requestId: action.requestId, response: action.response });
    } catch (error) {
      call = Promise.reject(error);
    }
    call.then(
      () => setAnswers(resolved(answersRef.current, rowKey, Date.now())),
      (error: unknown) => {
        setAnswers(rejected(answersRef.current, rowKey));
        show({ message: `Couldn’t answer: ${message(error)}`, error: true });
      },
    );
  };

  const handlers = {
    press(row: NodeRow) {
      setFocusedKey(row.key);
      if (inert(row)) return;
      if (row.kind !== "workspace") setRowExpanded(row.key, !row.expanded);
      else if (row.node.queue?.opensAgent) openAgent(row.node.queue.opensAgent, row.node.workspaceKey);
      else openWorkspace(row.node.workspaceKey);
    },
    action(row: NodeRow, action: QueueAction) {
      setFocusedKey(row.key);
      if (action.id === "archiveAll") {
        confirmArchiveAll(row.key, action.workspaceKeys);
        return;
      }
      if (row.kind !== "workspace") return;
      const workspace = row.node;
      switch (action.id) {
        case "openPr":
          openPr(action.url);
          return;
        case "review":
          openWorkspace(workspace.workspaceKey);
          return;
        case "seen":
          markRowSeen(workspace.workspaceKey);
          return;
        case "answer":
          answerInInbox(workspace.workspaceKey);
          return;
        case "archiveRun":
          confirmArchiveRun(row.key, action.rootKey);
          return;
        case "openAgent":
          openAgent(action.agentKey, workspace.workspaceKey);
          return;
        case "respond":
          respond(
            row.key,
            workspace.workspaceKey,
            action,
            workspace.queue?.actions?.indexOf(action) ?? -1,
          );
          return;
        case "prompt": {
          setMenu(null);
          const restored = draftFor(draft.current, workspace.workspaceKey, action.label);
          draft.current = null;
          const info = workspaceByKey.get(workspace.workspaceKey);
          setComposer({
            id: newId(),
            rowKey: row.key,
            workspaceKey: workspace.workspaceKey,
            agentKey: action.agentKey,
            purpose: action.label,
            prompt: restored ?? action.prompt,
            hold: captureQueueHold(info),
          });
          return;
        }
        case "archive": {
          // The row is re-checked on current data at confirm: one that changed isn't archived.
          const shown = { reasons: [...action.reasons], branchDeleted: action.branchDeleted === true };
          const press: ArchivePress =
            mode === "cleanup"
              ? {
                  from: "cleanup",
                  section: currentCleanupSection(workspace.workspaceKey, cleanupInput),
                  shown,
                }
              : mode === "ship"
                ? { from: "ship", shown }
                : { from: "menu", shown };
          setConfirm({
            confirmation: action.branchDeleted
              ? branchDeletedConfirmation(workspace.title)
              : archiveConfirmation(workspace.title, action.reasons),
            key: row.key,
            keyboard: false,
            focusAfter: null,
            run: () => {
              if (!archivePressOk(press, workspace.workspaceKey, liveInput())) {
                show(archiveSkippedToast(workspace.title));
                return;
              }
              void archiveWorkspace(workspace.workspaceKey);
            },
          });
          return;
        }
        case "kill": {
          const targets = action.targets;
          setConfirm({
            confirmation: killConfirmation(targets.length, workspace.title),
            key: row.key,
            keyboard: false,
            focusAfter: null,
            run: () => void killTerminals(workspace.workspaceKey, targets),
          });
          return;
        }
      }
    },
    toggle(row: NodeRow) {
      setFocusedKey(row.key);
      setRowExpanded(row.key, !row.expanded);
    },
    longPress(row: NodeRow) {
      if (inert(row)) return;
      setMenu({ key: row.key, anchor: null, keyboard: false });
    },
    openMenuAtPoint(row: NodeRow, point: ContextMenuPoint) {
      if (compact || inert(row)) return;
      if (point.keyboard) {
        if (Date.now() - keyboardMenuAt.current < 400) return;
        openMenuForKeyboard(row);
        return;
      }
      setPicker(null);
      setFocusedKey(row.key);
      toLocal((origin) =>
        setMenu({
          key: row.key,
          anchor: { kind: "point", x: point.x - origin.x, y: point.y - origin.y },
          keyboard: false,
        }),
      );
    },
    openMenuFromButton(row: NodeRow, button: View | null) {
      if (inert(row)) return;
      const last = dismissed.current;
      // The press that closed this row's menu shouldn't reopen it.
      if (last && last.key === row.key && Date.now() - last.at < 300) return;
      setPicker(null);
      setFocusedKey(row.key);
      if (touch || !button) {
        setMenu({ key: row.key, anchor: null, keyboard: false });
        return;
      }
      button.measureInWindow((x, y, width, height) =>
        toLocal((origin) =>
          setMenu({
            key: row.key,
            anchor: { kind: "rect", x: x - origin.x, y: y - origin.y, width, height },
            keyboard: false,
          }),
        ),
      );
    },
    focused(key: string) {
      setFocusedKey(key);
      if (
        focusFromKeyboard({
          now: Date.now(),
          pointerDownAt: pointerDownAt.current,
          programmatic: programmaticFocus.current,
        })
      )
        setKeyboardActive(true);
    },
    blurred(key: string) {
      setFocusedKey((current) => (current === key ? null : current));
    },
    register(key: string, node: View | null) {
      if (node) nodes.current.set(key, node);
      else nodes.current.delete(key);
    },
    dragStart(subject: DragSubject, key: string) {
      dragRef.current = { subject, key };
      setDrag({ subject, key });
      setMenu(null);
      setPicker(null);
    },
    dragEnd() {
      dragRef.current = null;
      setDrag(null);
      setDropTarget(null);
    },
    dropVerdict(folderId: string | null): DropVerdict | null {
      const current = dragRef.current;
      return current ? dropVerdict(layoutRef.current, current.subject, folderId) : null;
    },
    dropOver(target: string, verdict: DropVerdict) {
      setDropTarget((current) =>
        current?.target === target && current.verdict === verdict ? current : { target, verdict },
      );
    },
    dropLeave(target: string) {
      setDropTarget((current) => (current?.target === target ? null : current));
    },
    openPr(url: string) {
      openPr(url);
    },
    archive(row: NodeRow) {
      setPicker(null);
      select(row, "archive");
    },
    drop(folderId: string | null) {
      const current = dragRef.current;
      handlers.dragEnd();
      if (!current || dropVerdict(layoutRef.current, current.subject, folderId) !== "ok") return;
      const subject = moveSubjectOf(current.subject);
      if (subject) void moveTo(subject, folderId);
    },
  };
  const latest = useRef(handlers);
  latest.current = handlers;

  const environment = useMemo<RowEnvironment>(
    () => ({
      theme,
      compact,
      touch,
      dense,
      dragEnabled,
      press: (row) => latest.current.press(row),
      toggle: (row) => latest.current.toggle(row),
      longPress: (row) => latest.current.longPress(row),
      openMenuAtPoint: (row, point) => latest.current.openMenuAtPoint(row, point),
      openMenuFromButton: (row, button) => latest.current.openMenuFromButton(row, button),
      focused: (key) => latest.current.focused(key),
      blurred: (key) => latest.current.blurred(key),
      register: (key, node) => latest.current.register(key, node),
      dragStart: (subject, key) => latest.current.dragStart(subject, key),
      dragEnd: () => latest.current.dragEnd(),
      dropVerdict: (folderId) => latest.current.dropVerdict(folderId),
      dropOver: (target, verdict) => latest.current.dropOver(target, verdict),
      dropLeave: (target) => latest.current.dropLeave(target),
      drop: (folderId) => latest.current.drop(folderId),
      openPr: (url) => latest.current.openPr(url),
      action: (row, action) => latest.current.action(row, action),
      archive: (row) => latest.current.archive(row),
    }),
    [theme, compact, touch, dense, dragEnabled],
  );

  // The toolbar and the space below the tree take drops for the top level. The space below
  // mounts only once the view state loads, hence `viewReady`.
  useEffect(() => {
    if (!dragEnabled || !viewReady) return;
    const cleanups = [
      [toolbar.current, TOOLBAR],
      [endArea.current, END],
    ].map(([node, target]) =>
      attachDropTarget(node, {
        verdict: () => environment.dropVerdict(null),
        onOver: (verdict) => environment.dropOver(target as string, verdict),
        onLeave: () => environment.dropLeave(target as string),
        onDrop: () => environment.drop(null),
      }),
    );
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [dragEnabled, viewReady, environment]);

  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    // Drops call dragEnd themselves; this covers a drop elsewhere or an unmounted source.
    return watchDragEnd(() => setTimeout(() => environment.dragEnd(), 0));
  }, [dragging, environment]);

  // ---------------------------------------------------------------- search field

  useEffect(() => watchFindShortcut(root.current, () => searchInput.current?.focus()), []);

  /** Enter in the search field opens the first match as a press would, held and seen in Catch up. */
  const openFirstMatch = () => {
    const first = sectionSearch.firstWorkspace ?? search.firstWorkspace;
    if (first) openWorkspace(first);
  };
  const onSearchKey = (event: { nativeEvent: { key: string }; preventDefault(): void }) => {
    const key = event.nativeEvent.key;
    if (key === "Escape") {
      event.preventDefault();
      if (query !== "") setQuery("");
      else searchInput.current?.blur();
    } else if (key === "ArrowDown") {
      const first = nodeRows[0];
      if (!first) return;
      event.preventDefault();
      setKeyboardActive(true);
      focusRow(first.key);
    }
  };

  // ---------------------------------------------------------------- composer

  const agentDetailsRef = useRef(agentDetails);
  agentDetailsRef.current = agentDetails;
  const composerAgent = composer
    ? agentDetails.agents.find((agent) => agent.key === composer.agentKey)
    : undefined;
  const composerWorkspace = composer ? workspaceByKey.get(composer.workspaceKey) : undefined;
  const composerName = composerWorkspace
    ? (composerWorkspace.title ?? composerWorkspace.name)
    : "the workspace";

  const composerRef = useRef(composer);
  composerRef.current = composer;
  /** The last send of the current composer, so a retry of the same text reuses its message id. */
  const attempt = useRef<{ composerId: string; attempt: SendAttempt } | null>(null);

  /**
   * Sends the composer's text to its agent, refreshed first: refused while it waits on a request,
   * else always steered (`composerSend`). Throws the message to show while the composer is open;
   * once it's gone (mode switch), the result shows as a toast. A refusal keeps the text.
   */
  const sendComposer = async (current: ComposerState, text: string) => {
    const details = agentDetailsRef.current;
    const ref = details.refs.get(current.agentKey);
    if (!ref) throw new Error(sendFailure("the agent isn’t available any more"));
    const agent = details.agents.find((item) => item.key === current.agentKey);
    const workspace = workspaceByKey.get(current.workspaceKey);
    // A send clears pending permissions; one that arrived while typing is answered first.
    const waiting = (agentStore.agents().get(current.agentKey)?.requests.length ?? 0) > 0;
    if (waiting || (workspace && needsAnswer(workspace.indicator, agent ?? null)))
      throw new Error(sendFailure("the agent is waiting on a request. Open the workspace to answer it."));
    const last = attempt.current?.composerId === current.id ? attempt.current.attempt : null;
    const next = nextAttempt(last, text, newId);
    attempt.current = { composerId: current.id, attempt: next };
    sending.current = current.id;
    let failure: string | null = null;
    try {
      const handle = paseo.agents.ref(ref);
      let refreshed: Parameters<typeof composerSend>[0];
      try {
        const result = await handle.refresh();
        refreshed = { pendingPermissions: result === null ? null : handle.pendingPermissions };
      } catch (error) {
        refreshed = { error: message(error) };
      }
      const decision = composerSend(refreshed, next.messageId);
      if (decision.kind === "refuse") failure = decision.message;
      else await handle.send(text, decision.options);
    } catch (error) {
      failure = sendFailure(message(error));
    } finally {
      if (sending.current === current.id) sending.current = null;
    }
    if (failure !== null) {
      if (composerRef.current?.id === current.id) throw new Error(failure);
      show({ message: failure, error: true });
      return;
    }
    setComposer((open) => (open?.id === current.id ? null : open));
    if (draft.current?.workspaceKey === current.workspaceKey) draft.current = null;
    show({ message: sentMessage(agent?.title ?? null, composerName) });
  };

  // The composer follows its workspace's row as it moves between sections. On desktop it closes
  // once no row shows it (archived, filtered out, collapsed); the sheet on touch needs no row.
  const composerRow = composer
    ? (rowByKey.get(composer.rowKey) ??
      nodeRows.find((row) => row.kind === "workspace" && row.node.workspaceKey === composer.workspaceKey))
    : undefined;
  const composerGone =
    composer !== null && (touch ? !workspaceByKey.has(composer.workspaceKey) : !composerRow);
  // Its text stays in `draft`, so reopening it from the row restores it.
  useEffect(() => {
    if (composerGone) setComposer(null);
  }, [composerGone]);

  const composerElement = composer ? (
    <Composer
      key={composer.id}
      title={composerTitle(composerAgent?.title ?? null, composerName)}
      initial={composer.prompt}
      running={composerAgent?.status === "running"}
      theme={theme}
      touch={touch}
      onChange={(text) => {
        draft.current = { workspaceKey: composer.workspaceKey, purpose: composer.purpose, text };
      }}
      onSend={(text) => sendComposer(composer, text)}
      onCancel={() => {
        setComposer(null);
        draft.current = null;
        if (composerRow) focusSoon(composerRow.key);
      }}
    />
  ) : null;

  // ---------------------------------------------------------------- render

  const muted = theme.colors.foregroundMuted;
  const tabbableKey =
    (focusedKey && rowByKey.has(focusedKey) ? focusedKey : null) ??
    (selectedKey && rowByKey.has(selectedKey) ? selectedKey : null) ??
    nodeRows[0]?.key ??
    null;
  const dropOn = (target: string) =>
    dropTarget?.target === target && dropTarget.verdict !== "noop" ? dropTarget.verdict : null;
  const dropBorder = (verdict: DropVerdict | null) =>
    verdict === "ok"
      ? theme.colors.accent
      : verdict === "bad"
        ? theme.colors.statusDanger
        : drag
          ? theme.colors.border
          : "transparent";

  const newFolderRow = (depth: number) =>
    edit?.kind === "new" ? (
      <View
        key="new-folder"
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          minHeight: compact ? 40 : 28,
          paddingVertical: compact ? 10 : 6,
          paddingLeft: 12 + depth * INDENT + 14,
          paddingRight: 12,
        }}
      >
        <View style={{ width: 14, height: 16, marginRight: 8, alignItems: "center", justifyContent: "center" }}>
          <Icon name="Folder" size={14} color={muted} />
        </View>
        <InlineName
          initial=""
          placeholder="New folder name"
          theme={theme}
          onSave={(name, fromBlur) => void saveEdit(edit, name, fromBlur)}
          onCancel={cancelEdit}
        />
      </View>
    ) : null;

  const renderedRows: ReactNode[] = [];
  const renderRow = (row: TreeRow) => {
    if (row.kind === "empty") {
      const editingInside =
        edit?.kind === "new" && edit.parentId !== null && row.parentKey === rowKey("folder", edit.parentId);
      if (!editingInside)
        renderedRows.push(<EmptyRow key={row.key} depth={row.depth} label={row.label} theme={theme} />);
      return;
    }
    const editing = edit && edit.kind !== "new" && edit.key === row.key ? edit : null;
    renderedRows.push(
      <Row
        key={row.key}
        row={row}
        selected={isSelected(row)}
        focused={keyboardActive && row.key === focusedKey}
        tabbable={row.key === tabbableKey}
        menuOpen={menu?.key === row.key}
        dragging={drag?.key === row.key}
        drop={dropOn(row.key)}
        highlight={matches.has(row.key) ? terms : null}
        agentLines={search.agentLines.get(row.key) ?? sectionSearch.agentLines.get(row.key) ?? null}
        counts={
          counts && !row.expanded && (row.kind === "folder" || row.kind === "project")
            ? (counts.get(row.key) ?? null)
            : null
        }
        flash={flash === row.key}
        busy={busy.has(row.kind === "workspace" ? row.node.workspaceKey : row.key)}
        answering={answeringOf(answers.rows.get(row.key))}
        editor={
          editing ? (
            <InlineName
              initial={editing.initial}
              placeholder={editing.kind === "folder" ? "Folder name" : "Workspace name"}
              theme={theme}
              onSave={(name, fromBlur) => void saveEdit(editing, name, fromBlur)}
              onCancel={cancelEdit}
            />
          ) : undefined
        }
      />,
    );
    if (edit?.kind === "new" && row.kind === "folder" && edit.parentId === row.node.id && row.expanded)
      renderedRows.push(newFolderRow(row.depth + 1));
    if (composerRow?.key === row.key && !touch)
      renderedRows.push(<View key="composer">{composerElement}</View>);
  };
  // Cleanup without PR or git data says so above Still running.
  if (cleanup?.unavailable) {
    const notice = cleanupNotice(cleanup.unavailable);
    renderedRows.push(<QueueEmpty key="notice" title={notice.title} body={notice.body} theme={theme} />);
  }
  // Requests and Asked in chat wait for the agent feed; Failed and Finished render meanwhile.
  if (inbox?.loading)
    renderedRows.push(<EmptyRow key="loading" depth={0} label="Loading requests…" theme={theme} />);
  for (const row of sectionRows) renderRow(row);
  if (mode === "focus" && sectionRows.length > 0 && treeRows.length > 0)
    renderedRows.push(<Divider key="divider" label="Folders" theme={theme} />);
  if (edit?.kind === "new" && edit.parentId === null && !flatOnly)
    renderedRows.push(newFolderRow(0));
  for (const row of treeRows) renderRow(row);
  // Until every online host's feed has loaded once, an empty Ship or Cleanup would be a false
  // empty state.
  // Catch up waits only for its baseline: the first run writes one once the feeds have loaded. A
  // host down later hides only its Gone rows and PR comparisons.
  const catchUpLoading = catchUpResult !== null && catchup.baseline === undefined;
  if (catchUpLoading && catchup.error !== null) {
    const title = catchup.status === "invalid" ? "Saved Catch up baseline is invalid" : "Couldn't load Catch up";
    renderedRows.push(<QueueEmpty key="empty" title={title} body={catchup.error} theme={theme} />);
  } else if ((((ship && !ship.unavailable) || (cleanup && !cleanup.unavailable)) && !feedLoaded) || catchUpLoading)
    renderedRows.push(<EmptyRow key="loading" depth={0} label="Loading…" theme={theme} />);
  else if (ship && rows.length === 0) {
    const empty = shipEmpty({ unavailable: ship.unavailable, searching });
    renderedRows.push(<QueueEmpty key="empty" title={empty.title} body={empty.body} theme={theme} />);
  } else if (cleanup && rows.length === 0) {
    if (!cleanup.unavailable || searching) {
      const empty = cleanupEmpty(searching);
      renderedRows.push(<QueueEmpty key="empty" title={empty.title} body={empty.body} theme={theme} />);
    }
  } else if (runs && rows.length === 0) {
    const empty = runsEmpty(searching);
    renderedRows.push(<QueueEmpty key="empty" title={empty.title} body={empty.body} theme={theme} />);
  } else if (catchUpResult && catchup.baseline && rows.length === 0) {
    const empty = catchUpEmpty({
      searching,
      tracking: catchup.baseline.at === firstRunAt,
      at: Date.parse(catchup.baseline.at),
      now,
      working: catchUpResult.working,
    });
    renderedRows.push(<QueueEmpty key="empty" title={empty.title} body={empty.body} theme={theme} />);
  } else if (inbox && rows.length === 0 && !inbox.loading) {
    const empty = inboxEmpty({ searching, working: inbox.working });
    renderedRows.push(<QueueEmpty key="empty" title={empty.title} body={empty.body} theme={theme} />);
  } else if (searching && rows.length === 0)
    renderedRows.push(<EmptyRow key="no-matches" depth={0} label="No matches" theme={theme} />);
  else if (mode === "open" && rows.length === 0)
    renderedRows.push(<EmptyRow key="none-open" depth={0} label="No open workspaces" theme={theme} />);
  if (cleanup) renderedRows.push(<QueueFooter key="footer" text={CLEANUP_FOOTER} theme={theme} />);
  if (runs) renderedRows.push(<QueueFooter key="footer" text={runsFooter(runs.outside)} theme={theme} />);
  if (catchUpResult && catchUpResult.listed > 0 && !catchUpLoading)
    renderedRows.push(
      <QueueFooter key="footer" text={catchUpFooter(catchUpResult.unchanged)} theme={theme} />,
    );
  const inboxNote = inbox && !inbox.loading ? inboxFooter(sectionSearch.sections, inbox.working) : null;
  if (inboxNote) renderedRows.push(<QueueFooter key="footer" text={inboxNote} theme={theme} />);
  // Counts follow the search; Ship, Cleanup and Inbox show none while their data is missing.
  const stripText =
    ship && !ship.unavailable
      ? shipStrip(sectionSearch.sections)
      : cleanup && !cleanup.unavailable && feedLoaded
        ? cleanupStrip(sectionSearch.sections)
        : inbox && !inbox.loading
          ? inboxStrip(sectionSearch.sections, now)
          : runs
            ? runsStrip(sectionSearch.sections)
            : "";
  const catchUpStripInfo =
    catchUpResult && catchup.baseline && !catchUpLoading
      ? catchUpStrip(
          sectionSearch.sections,
          catchUpResult.listed,
          Date.parse(catchup.baseline.at),
          now,
        )
      : null;

  const menuRow = menu ? rowByKey.get(menu.key) : undefined;
  const menuPr = usePrFrom(prStore, menuRow?.kind === "workspace" ? menuRow.node.workspaceKey : null);
  const menuEntries = menuRow
    ? menuFor(
        menuRow.kind === "folder"
          ? {
              kind: "folder",
              pinned: menuRow.node.pinned,
              parentName: parentFolderName(layout, menuRow.node.id),
            }
          : menuRow.kind === "project"
            ? { kind: "project", placed: menuRow.node.folderId !== null }
            : menuRow.kind === "workspace"
              ? {
                  kind: "workspace",
                  pinned: menuRow.node.pinned,
                  branch: menuRow.node.branch,
                  showInFolders: menuRow.node.detail !== undefined,
                  pr: menuPr,
                  labels: allWorkspaceByKey.get(menuRow.node.workspaceKey)?.labels ?? [],
                }
              : {
                  kind: "section",
                  expanded: menuRow.expanded,
                  project: menuRow.node.projectKey !== null,
                },
      ).filter(
        (entry) =>
          editable ||
          entry.type === "separator" ||
          !(menuRow.kind === "project" && (entry.id === "move" || entry.id === "removeFromFolder")),
      )
    : [];
  const menuList =
    menuRow ? (
      <MenuList
        title={touch ? null : rowName(menuRow)}
        entries={menuEntries}
        theme={theme}
        compact={touch}
        autoFocus={menu?.keyboard ?? false}
        onSelect={(action) => select(menuRow, action)}
        onClose={closeMenu}
      />
    ) : null;

  const pickerSubject = picker?.kind === "move" ? picker.subject : undefined;
  const pickerList = pickerSubject ? (
    <FolderPickerList
      // The sheet carries the title when there is no row to anchor a popover.
      title={touch || !picker?.anchor ? null : `Move ${quoted(pickerSubject.name)} to…`}
      options={folderOptions(
        layout,
        pickerSubject.kind === "folder"
          ? {
              current: layout.folders.find((folder) => folder.id === pickerSubject.id)?.parentId ?? null,
              exclude: pickerSubject.id,
            }
          : { current: pickerSubject.folderId },
      )}
      footer={
        pickerSubject.kind === "folder"
          ? `${quoted(pickerSubject.name)} and its subfolders are hidden: a folder can't move into itself.`
          : null
      }
      theme={theme}
      compact={touch}
      onSelect={(folderId) => {
        setPicker(null);
        void moveTo(pickerSubject, folderId);
      }}
      onClose={closePicker}
    />
  ) : null;

  const labelList = labelTarget ? (
    <LabelPickerList
      title={touch || !labelTarget.anchor ? null : `Labels on ${quoted(labelTarget.name)}`}
      choices={labelRows}
      theme={theme}
      compact={touch}
      autoFocus={labelTarget.keyboard}
      onToggle={(choice) => setLabel(labelTarget.workspaceKey, choice)}
      onCreate={(name) => {
        const choice = newLabel(name, labelRows);
        const row = choice && labelRows.find((item) => labelKey(item.name) === labelKey(choice.name));
        // An existing label waits for its call like a press does.
        if (choice && !choice.assigned && !row?.pending) setLabel(labelTarget.workspaceKey, choice);
      }}
      onClose={closePicker}
    />
  ) : null;

  const banner =
    settings.status === "invalid" || settings.status === "error" ? (
      <View
        style={{
          margin: 8,
          padding: 10,
          gap: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.statusDanger,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 12, lineHeight: 16 }}>
          {settings.status === "invalid"
            ? `Saved folders are invalid: ${settings.error}`
            : `Couldn't load folders: ${settings.error}`}
        </Text>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {settings.status === "error" ? (
            <BannerButton label="Retry" theme={theme} onPress={() => void settings.reload()} />
          ) : confirmReset ? (
            <>
              <BannerButton
                label="Delete all folders"
                danger
                theme={theme}
                onPress={() => {
                  setConfirmReset(false);
                  void settings.reset();
                }}
              />
              <BannerButton label="Cancel" theme={theme} onPress={() => setConfirmReset(false)} />
            </>
          ) : (
            <BannerButton label="Reset folders…" theme={theme} onPress={() => setConfirmReset(true)} />
          )}
        </View>
      </View>
    ) : null;

  const toolbarDrop = dropOn(TOOLBAR);
  const currentMode = modeLabel(mode);
  const hoverFill = (state: { pressed: boolean }, open = false) =>
    (state as { hovered?: boolean }).hovered || state.pressed || open
      ? theme.colors.surface1
      : undefined;
  const toolbarIcon = (options: {
    icon: string;
    label: string;
    disabled?: boolean;
    open?: boolean;
    register?: (node: View | null) => void;
    onPress(): void;
  }) => (
    <Pressable
      ref={options.register}
      accessibilityRole="button"
      accessibilityLabel={options.label}
      accessibilityState={{
        disabled: !!options.disabled,
        ...(options.open === undefined ? {} : { expanded: options.open }),
      }}
      disabled={options.disabled}
      onPress={options.onPress}
      style={(state) => ({
        width: compact ? 32 : 24,
        height: compact ? 32 : 24,
        borderRadius: 6,
        alignItems: "center",
        justifyContent: "center",
        opacity: options.disabled ? 0.5 : 1,
        backgroundColor: hoverFill(state, options.open),
      })}
    >
      <Icon name={options.icon} size={14} color={options.open ? theme.colors.foreground : muted} />
    </Pressable>
  );

  const choiceEntries: ChoiceEntry[] = choice
    ? choice.kind === "mode"
      ? modeMenu(mode).slice(touch ? 1 : 0)
      : displayMenu(prefs, touch)
    : [];
  const choiceTitle = choice?.kind === "mode" ? "View" : "Display";
  const choiceList = choice ? (
    <ChoiceList
      key={choice.kind}
      title={null}
      entries={choiceEntries}
      theme={theme}
      compact={touch}
      autoFocus={choice.keyboard}
      onSelect={(entry) => {
        closeChoice(false);
        if (entry.set.mode) switchMode(entry.set.mode);
        else setPrefs(entry.set);
      }}
      onClose={() => closeChoice(true)}
    />
  ) : null;

  const groupBar =
    mode === "open" ? (
      <View
        accessibilityRole="radiogroup"
        accessibilityLabel="Group by"
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 2,
          height: compact ? 36 : 26,
          marginTop: 2,
          marginHorizontal: 4,
          paddingLeft: 6,
          paddingRight: 8,
        }}
      >
        {GROUP_BYS.map((groupBy) => {
          const checked = prefs.groupBy === groupBy;
          return (
            <Pressable
              key={groupBy}
              accessibilityRole="radio"
              accessibilityLabel={`Group by ${GROUP_LABELS[groupBy].toLowerCase()}`}
              accessibilityState={{ checked }}
              onPress={() => setPrefs({ groupBy })}
              style={(state) => ({
                flexShrink: 1,
                minWidth: 0,
                height: compact ? 28 : 20,
                paddingHorizontal: compact ? 8 : 6,
                borderRadius: 5,
                justifyContent: "center",
                backgroundColor: checked ? theme.colors.surface2 : hoverFill(state),
              })}
            >
              <Text
                numberOfLines={1}
                selectable={false}
                style={{
                  color: checked ? theme.colors.foreground : muted,
                  fontSize: compact ? 13 : 11,
                }}
              >
                {GROUP_LABELS[groupBy]}
              </Text>
            </Pressable>
          );
        })}
        <View style={{ flexGrow: 1, flexShrink: 1, minWidth: 4 }} />
        <Text
          numberOfLines={1}
          selectable={false}
          style={{ flexShrink: 0, color: muted, fontSize: 11, fontVariant: ["tabular-nums"] }}
        >
          {openCount(entities.workspaces)} open
        </Text>
      </View>
    ) : null;

  return (
    <View
      ref={root}
      collapsable={false}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((current) =>
          current.width === width && current.height === height ? current : { width, height },
        );
      }}
      style={{ flex: 1, minHeight: 0 }}
    >
      <View
        ref={toolbar}
        collapsable={false}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 2,
          height: compact ? 40 : 32,
          marginTop: 4,
          marginHorizontal: 4,
          paddingLeft: 4,
          paddingRight: 4,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: dropBorder(toolbarDrop),
          backgroundColor: toolbarDrop === "ok" ? theme.colors.surface2 : undefined,
        }}
      >
        {drag ? (
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <Icon name="ArrowUpFromLine" size={12} color={muted} />
            <Text selectable={false} style={{ color: muted, fontSize: 11 }}>
              Move to top level
            </Text>
          </View>
        ) : (
          <>
            <Pressable
              ref={modeButton}
              accessibilityRole="button"
              accessibilityLabel={`View: ${currentMode.label}`}
              accessibilityState={{ disabled: !viewReady, expanded: choice?.kind === "mode" }}
              disabled={!viewReady}
              onPress={() => openChoice("mode", modeButton.current)}
              style={(state) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                height: compact ? 32 : 24,
                paddingLeft: 8,
                paddingRight: 6,
                borderRadius: 6,
                opacity: viewReady ? 1 : 0.5,
                backgroundColor: hoverFill(state, choice?.kind === "mode"),
              })}
            >
              <Icon name={currentMode.icon} size={13} color={theme.colors.foreground} />
              <Text
                selectable={false}
                style={{ color: theme.colors.foreground, fontSize: compact ? 14 : 12, fontWeight: "500" }}
              >
                {currentMode.label}
              </Text>
              <Icon name="ChevronDown" size={12} color={muted} />
            </Pressable>
            <View style={{ flex: 1 }} />
            {!flatOnly
              ? toolbarIcon({
                  icon: "FolderPlus",
                  label: "New folder",
                  disabled: !editable,
                  onPress: () => {
                    setChoice(null);
                    setEdit({ kind: "new", parentId: null });
                  },
                })
              : null}
            {displayMenu(prefs, touch).length === 0
              ? null
              : toolbarIcon({
                  icon: "SlidersHorizontal",
                  label: "Display preferences",
                  disabled: !viewReady,
                  open: choice?.kind === "display",
                  register: (node) => {
                    displayButton.current = node;
                  },
                  onPress: () => openChoice("display", displayButton.current),
                })}
          </>
        )}
      </View>
      <PrFeedBoundary store={prStore}>
        <PrFeed store={prStore} />
      </PrFeedBoundary>
      {catchupOn ? <CatchupDocument onChange={setCatchup} /> : null}
      {terminals.feeds}
      {inboxOn ? (
        <AgentFeedBoundary store={agentStore}>
          <AgentFeed store={agentStore} />
        </AgentFeedBoundary>
      ) : null}
      <FeedBar
        store={prStore}
        agentStore={agentStore}
        inbox={inboxOn}
        order={queueMode ? QUEUE_BAR_ORDER[mode as keyof typeof QUEUE_BAR_ORDER] : null}
        theme={theme}
        compact={compact}
      />
      <View
        style={{
          minWidth: 0,
          flexDirection: "row",
          marginTop: 2,
          marginHorizontal: 8,
          alignItems: "center",
          gap: 6,
          height: compact ? 32 : 24,
          paddingLeft: 8,
          paddingRight: 2,
          borderRadius: 6,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <Icon name="Search" size={12} color={muted} />
        <TextInput
          ref={searchInput}
          value={query}
          onChangeText={(text) => {
            dropAnswerReveal();
            setQuery(text);
          }}
          placeholder="Search"
          placeholderTextColor={muted}
          accessibilityLabel="Search folders, projects, workspaces and agents"
          autoCapitalize="none"
          autoCorrect={false}
          spellCheck={false}
          returnKeyType="search"
          submitBehavior="submit"
          blurOnSubmit={false}
          onFocus={() => {
            setMenu(null);
            setPicker(null);
            setChoice(null);
          }}
          onKeyPress={onSearchKey}
          onSubmitEditing={openFirstMatch}
          style={{
            flex: 1,
            minWidth: 0,
            height: "100%",
            paddingVertical: 0,
            paddingHorizontal: 0,
            color: theme.colors.foreground,
            fontSize: compact ? 14 : 12,
            ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
          }}
        />
        {query !== "" ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Clear search"
            focusable={false}
            hitSlop={6}
            onPress={() => {
              setQuery("");
              searchInput.current?.focus();
            }}
            style={{
              width: compact ? 28 : 20,
              height: compact ? 28 : 20,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <Icon name="X" size={12} color={muted} />
          </Pressable>
        ) : null}
      </View>
      {groupBar}
      <Strip
        text={catchUpStripInfo?.text ?? stripText}
        theme={theme}
        touch={touch}
        action={
          catchUpStripInfo?.button
            ? { label: "Mark all seen", icon: "CheckCheck", onPress: markAllSeenNow }
            : null
        }
      />
      {banner}
      {settings.status === "loading" || !viewReady ? (
        <Loading />
      ) : (
        <ScrollView
          ref={scroll}
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1, paddingTop: 2, paddingHorizontal: 4, paddingBottom: 8 }}
          scrollEventThrottle={16}
          onScrollBeginDrag={dropAnswerReveal}
          {...wheelProps(dropAnswerReveal)}
          onScroll={() => {
            if (menu) closeMenu();
            if (picker && !touch) closePicker();
            if (choice && !touch) closeChoice(false);
          }}
          keyboardShouldPersistTaps="handled"
        >
          <ClockContext.Provider value={now}>
            <RowContext.Provider value={environment}>
              <PrFeedContext.Provider value={prStore}>
                <View
                  ref={list}
                  collapsable={false}
                  {...(isWeb && !compact ? keyDownProps(onKey) : {})}
                  accessibilityLabel={
                    mode === "open"
                      ? "Open workspaces"
                      : mode === "ship"
                        ? "Pull requests to ship"
                        : mode === "inbox"
                          ? "Requests waiting on you"
                        : mode === "cleanup"
                          ? "Workspaces to clean up"
                          : mode === "runs"
                            ? "Coordinator runs"
                            : mode === "catchup"
                              ? "Changes since you last looked"
                              : "Folders and projects"
                  }
                >
                  {renderedRows}
                </View>
              </PrFeedContext.Provider>
            </RowContext.Provider>
          </ClockContext.Provider>
          {flatOnly ? null : (
            <View
              ref={endArea}
              collapsable={false}
              style={{
                flexGrow: 1,
                minHeight: 32,
                marginTop: drag ? 4 : 0,
                borderRadius: 6,
                borderWidth: 1,
                borderColor: dropBorder(dropOn(END)),
                backgroundColor: dropOn(END) === "ok" ? theme.colors.surface2 : undefined,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              {drag ? (
                <Text selectable={false} style={{ color: muted, fontSize: 11 }}>
                  Top level
                </Text>
              ) : null}
            </View>
          )}
        </ScrollView>
      )}
      {toast ? <Toast toast={toast} theme={theme} onHide={hide} /> : null}
      {menu && menuRow && menuList ? (
        touch || !menu.anchor ? (
          <Sheet title={rowName(menuRow)} onClose={closeMenu}>
            {menuList}
          </Sheet>
        ) : (
          <Popover
            anchor={menu.anchor}
            bounds={size}
            theme={theme}
            label={`Actions for ${rowName(menuRow)}`}
            onClose={closeMenu}
          >
            {menuList}
          </Popover>
        )
      ) : null}
      {composer && touch ? (
        <Sheet
          title={composerTitle(composerAgent?.title ?? null, composerName)}
          onClose={() => {
            // Like Cancel, closing the sheet waits for a send in flight.
            if (sending.current === composer.id) return;
            setComposer(null);
            draft.current = null;
          }}
        >
          {composerElement}
        </Sheet>
      ) : null}
      {confirm ? (
        <ConfirmDialog
          confirmation={confirm.confirmation}
          theme={theme}
          touch={touch}
          onConfirm={() => closeConfirm(true)}
          onCancel={() => closeConfirm(false)}
        />
      ) : null}
      {labelTarget && labelList ? (
        touch || !labelTarget.anchor ? (
          <Sheet title={`Labels on ${quoted(labelTarget.name)}`} onClose={closePicker}>
            {labelList}
          </Sheet>
        ) : (
          <Popover
            anchor={labelTarget.anchor}
            bounds={size}
            theme={theme}
            width={260}
            label="Labels"
            onClose={closePicker}
          >
            {labelList}
          </Popover>
        )
      ) : null}
      {picker?.kind === "move" && pickerList ? (
        touch || !picker.anchor ? (
          <Sheet title={`Move ${quoted(picker.subject.name)} to…`} onClose={closePicker}>
            {pickerList}
          </Sheet>
        ) : (
          <Popover
            anchor={picker.anchor}
            bounds={size}
            theme={theme}
            width={260}
            label="Move to"
            onClose={closePicker}
          >
            {pickerList}
          </Popover>
        )
      ) : null}
      {choice && choiceList ? (
        touch || !choice.anchor ? (
          <Sheet key={choice.kind} title={choiceTitle} onClose={() => closeChoice(false)}>
            {choiceList}
          </Sheet>
        ) : (
          <Popover
            key={choice.kind}
            anchor={choice.anchor}
            bounds={size}
            theme={theme}
            width={choice.kind === "display" ? 252 : 232}
            label={choiceTitle}
            onClose={() => closeChoice(true)}
          >
            {choiceList}
          </Popover>
        )
      ) : null}
    </View>
  );
}

/**
 * "PR and CI status unavailable", below the switcher bar and above search. Dismissing hides it
 * for the session; it returns once the error changes, including a new failure after recovery.
 */
function FeedBar({
  store,
  agentStore,
  inbox,
  order,
  theme,
  compact,
}: {
  store: PrFeedStore;
  agentStore: AgentFeedStore;
  /** Inbox shows the agent feed's error first. */
  inbox: boolean;
  /** A queue mode's error order; null for Folders, Focus and All open and their two texts. */
  order: readonly WorkspaceFeedError[] | null;
  theme: PluginSidebarViewProps["theme"];
  compact: boolean;
}) {
  const viewError = useFeedBar(store);
  const queueError = useFeedBarFor(store, order ?? NO_ORDER);
  const agentError = useAgentFeedBar(agentStore, inbox);
  const inboxText = inbox ? inboxBar(agentError, queueError) : null;
  const text = inbox
    ? inboxText?.text
    : order === null
      ? viewError && FEED_MESSAGES[viewError]
      : queueError && QUEUE_FEED_MESSAGES[queueError];
  if (!text) return null;
  const muted = theme.colors.foregroundMuted;
  return (
    <View
      role="status"
      accessibilityLiveRegion="polite"
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 6,
        marginTop: 2,
        marginHorizontal: 8,
        paddingVertical: 4,
        paddingLeft: 8,
        paddingRight: 4,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <View style={{ marginTop: 1 }}>
        <Icon name="CircleAlert" size={12} color={theme.colors.statusWarning} />
      </View>
      <Text style={{ flex: 1, minWidth: 0, color: muted, fontSize: 11, lineHeight: 14 }}>
        {text}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
        hitSlop={6}
        onPress={() =>
          inboxText?.feed === "agent"
            ? agentStore.dismiss()
            : order === null
              ? store.dismiss()
              : store.dismiss(order)
        }
        style={(state) => ({
          width: compact ? 28 : 16,
          height: compact ? 28 : 16,
          marginVertical: compact ? -7 : 0,
          borderRadius: 4,
          alignItems: "center",
          justifyContent: "center",
          backgroundColor:
            (state as { hovered?: boolean }).hovered || state.pressed
              ? theme.colors.surface2
              : undefined,
        })}
      >
        <Icon name="X" size={12} color={muted} />
      </Pressable>
    </View>
  );
}

function BannerButton({
  label,
  danger,
  theme,
  onPress,
}: {
  label: string;
  danger?: boolean;
  theme: PluginSidebarViewProps["theme"];
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        paddingHorizontal: 10,
        paddingVertical: Platform.OS === "web" ? 4 : 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: danger ? theme.colors.statusDanger : theme.colors.border,
      }}
    >
      <Text style={{ color: danger ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 12 }}>
        {label}
      </Text>
    </Pressable>
  );
}
