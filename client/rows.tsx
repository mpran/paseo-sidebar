import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import {
  type ReactNode,
  createContext,
  memo,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import type { DragSubject } from "../shared/drop";
import { showsHoverArchive } from "../shared/menu-items";
import type { LinePart, QueueAction, QueueRow, Tone } from "../shared/queues";
import {
  type CiSummary,
  type PrInfo,
  ciColor,
  ciGlyph,
  ciTooltip,
  prAccessibility,
  prColor,
  prGlyph,
  prNumberMatches,
  prStateWord,
  prTooltip,
} from "../shared/pr";
import { highlightSegments } from "../shared/search";
import { type Indicator, dotStyle } from "../shared/status";
import type { TreeRow } from "../shared/tree";
import { type StatusCounts, countEntries, countsSummary, relativeTime } from "../shared/views";
import { ActionButton, LinePiece, toneColor } from "./queues";
import { useNow } from "./use-clock";
import { usePr } from "./use-pr-feed";
import {
  type ContextMenuPoint,
  type DropVerdict,
  attachDragSource,
  attachDropTarget,
  blockContextMenuProps,
  contextMenuProps,
  setTooltip,
} from "./web";

export const INDENT = 14;
const PAD = 12;
/** The hover Archive button's distance from the row's right edge, left of the ⋯. */
const ARCHIVE_RIGHT = 30;

type NodeRow = Exclude<TreeRow, { kind: "empty" }>;

/** Stable callbacks and shared values every row reads. */
export interface RowEnvironment {
  theme: PluginTheme;
  compact: boolean;
  /** Touch menus: ⋯ always shown, long-press opens the menu. */
  touch: boolean;
  /** Display → Compact on a desktop layout: one-line workspace rows. */
  dense: boolean;
  dragEnabled: boolean;
  press(row: NodeRow): void;
  toggle(row: NodeRow): void;
  longPress(row: NodeRow): void;
  openMenuAtPoint(row: NodeRow, point: ContextMenuPoint): void;
  openMenuFromButton(row: NodeRow, button: View | null): void;
  focused(key: string): void;
  blurred(key: string): void;
  register(key: string, node: View | null): void;
  dragStart(subject: DragSubject, key: string): void;
  dragEnd(): void;
  dropVerdict(folderId: string | null): DropVerdict | null;
  dropOver(target: string, verdict: DropVerdict): void;
  dropLeave(target: string): void;
  drop(folderId: string | null): void;
  /** Opens a pull request in the browser; a failure shows a toast. */
  openPr(url: string): void;
  /** A queue row's trailing action. */
  action(row: NodeRow, action: QueueAction): void;
  /** The hover Archive: the same confirm as the menu's Archive. */
  archive(row: NodeRow): void;
}

export const RowContext = createContext<RowEnvironment | null>(null);

function useRowEnvironment(): RowEnvironment {
  const environment = useContext(RowContext);
  if (!environment) throw new Error("Rows render inside the folders view");
  return environment;
}

export function rowName(row: NodeRow): string {
  if (row.kind === "workspace") return row.node.title;
  return row.kind === "section" ? row.node.label : row.node.name;
}

// ------------------------------------------------------------------ status dots

const DOT = 6;
const RING_STROKE = 1.5;
const RING = DOT + (1.5 + RING_STROKE) * 2;
const RING_PERIOD_MS = 900;

function SpinningRing({ color }: { color: string }) {
  const turn = useRef(new Animated.Value(0)).current;
  const [still, setStill] = useState(false);
  useEffect(() => {
    let cancelled = false;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => {
        if (!cancelled) setStill(reduce);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  useEffect(() => {
    if (still) return;
    const loop = Animated.loop(
      Animated.timing(turn, {
        toValue: 1,
        duration: RING_PERIOD_MS,
        easing: Easing.linear,
        useNativeDriver: Platform.OS !== "web",
      }),
    );
    loop.start();
    return () => loop.stop();
  }, [turn, still]);
  const circle: ViewStyle = {
    position: "absolute",
    width: RING,
    height: RING,
    borderRadius: RING / 2,
    borderWidth: RING_STROKE,
  };
  const rotate = turn.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "360deg"] });
  return (
    <>
      <View style={[circle, { borderColor: color, opacity: 0.3 }]} />
      <Animated.View
        style={[
          circle,
          { borderColor: "transparent", borderTopColor: color, opacity: 0.9 },
          { transform: [{ rotate }] },
        ]}
      />
    </>
  );
}

export const StatusDot = memo(function StatusDot({
  indicator,
  theme,
  label,
  aggregate = false,
}: {
  indicator: Indicator;
  theme: PluginTheme;
  label: string | null;
  aggregate?: boolean;
}) {
  const style = dotStyle(indicator, theme.colors);
  const size = aggregate ? DOT : DOT + 1;
  const dot = (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: style.color,
        opacity: style.opacity,
      }}
    />
  );
  let mark = dot;
  if (style.glyph === "alert") {
    const alert = aggregate ? 10 : 12;
    mark = (
      <View
        style={{
          width: alert,
          height: alert,
          borderRadius: alert / 2,
          backgroundColor: style.color,
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Icon name="CircleAlert" size={alert} color={theme.colors.surface0} />
      </View>
    );
  } else if (style.glyph === "dashed" && !aggregate) {
    mark = (
      <View
        style={{
          width: 10,
          height: 10,
          borderRadius: 5,
          borderWidth: RING_STROKE,
          borderStyle: "dashed",
          borderColor: style.color,
        }}
      />
    );
  } else if (style.ring && !aggregate) {
    mark = (
      <>
        <SpinningRing color={style.color} />
        {dot}
      </>
    );
  }
  return (
    <View
      accessible={label !== null}
      accessibilityLabel={label ?? undefined}
      style={{
        width: aggregate ? 12 : RING,
        height: aggregate ? 12 : RING,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {mark}
    </View>
  );
});

// ------------------------------------------------------------------ project avatar

// Paseo's identity colors (packages/app/src/styles/identity-colors.ts); backgrounds only.
const IDENTITY_COLORS = [
  "#7a6aa8",
  "#3d7ea6",
  "#388068",
  "#a4673a",
  "#b05c80",
  "#6a70b8",
  "#368080",
  "#b06260",
  "#8f7838",
  "#5179b0",
];

function identityColor(seed: string): string {
  let hash = 0;
  for (const char of seed) hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  return IDENTITY_COLORS[hash % IDENTITY_COLORS.length] as string;
}

function initial(name: string): string {
  const segment = name.split("/").pop() ?? name;
  return /[a-z0-9]/i.exec(segment)?.[0]?.toUpperCase() ?? "?";
}

function Avatar({ name, seed, theme }: { name: string; seed: string; theme: PluginTheme }) {
  return (
    <View
      style={{
        width: 14,
        height: 14,
        borderRadius: 4,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor: identityColor(seed),
      }}
    >
      <Text
        selectable={false}
        style={{
          color: theme.colors.accentForeground,
          fontSize: 9,
          lineHeight: 11,
          fontWeight: "600",
        }}
      >
        {initial(name)}
      </Text>
    </View>
  );
}

// ------------------------------------------------------------------ search highlight

/** `text` with the parts matching `terms` in the accent color at medium weight. */
function Highlighted({
  text,
  terms,
  theme,
}: {
  text: string;
  terms: readonly string[] | null;
  theme: PluginTheme;
}): ReactNode {
  if (!terms) return text;
  return highlightSegments(text, terms).map((segment, index) =>
    segment.match ? (
      <Text key={index} style={{ color: theme.colors.accent, fontWeight: "500" }}>
        {segment.text}
      </Text>
    ) : (
      segment.text
    ),
  );
}

// ------------------------------------------------------------------ rows

export interface RowProps {
  row: NodeRow;
  selected: boolean;
  focused: boolean;
  tabbable: boolean;
  menuOpen: boolean;
  dragging: boolean;
  /** Set while a drag hovers this row. */
  drop: DropVerdict | null;
  /** Replaces the label while renaming. */
  editor?: ReactNode;
  /** Search terms to highlight when this row matches the query, else null. */
  highlight: readonly string[] | null;
  /** Agent titles shown under a workspace that matches only through its agents. */
  agentLines: readonly string[] | null;
  /** Display → Counts: per-status counts on a collapsed folder or project, else null. */
  counts: StatusCounts | null;
  /** Briefly marks the row Show in folders revealed. */
  flash: boolean;
  /** A queue row's action call is running: spinner, buttons disabled. */
  busy?: boolean;
  /**
   * A request row's answer: the pressed button spins while its call runs; every button stays
   * disabled until the feed drops the request.
   */
  answering?: { index: number; done: boolean } | null;
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function accessibleLabel(
  row: NodeRow,
  agentLines: readonly string[] | null,
  counts: StatusCounts | null,
  pr: PrInfo | null,
): string {
  const status = counts
    ? `, ${countsSummary(counts)}`
    : row.aggregate
      ? `, ${row.aggregate.replace("_", " ")} inside`
      : "";
  switch (row.kind) {
    case "folder":
      return `${row.node.name}, folder, ${plural(row.node.projectCount, "project")}${row.node.pinned ? ", pinned" : ""}${status}`;
    case "project":
      return `${row.node.name}, project, ${plural(row.node.workspaceCount, "workspace")}${status}`;
    case "workspace": {
      const node = row.node;
      const parts = [node.title, node.queue?.gone ? "no longer open" : (node.indicatorLabel ?? node.indicator)];
      if (node.queue?.title) parts.unshift(node.queue.title);
      if (node.detail?.context) parts.push(node.detail.context);
      else if (node.branch) parts.push(`branch ${node.branch}`);
      if (node.projectName) parts.push(`project ${node.projectName}`);
      if (node.queue) parts.push(node.queue.tooltip.replace(/\n/g, ", "));
      else if (pr) parts.push(prAccessibility(pr).replace(/^, /, ""));
      if (node.detail?.workerOf) parts.push(`worker of ${node.detail.workerOf}`);
      if (node.pinned) parts.push("pinned");
      if (node.workers.length > 0) parts.push(plural(node.workers.length, "worker"));
      if (node.dim) parts.push("also listed above");
      for (const title of agentLines ?? []) parts.push(`agent ${title}`);
      return parts.join(", ") + status;
    }
    case "section":
      return `${row.node.label}, ${plural(row.node.count, "workspace")}`;
  }
}

/** "5m" after the row's time, refreshed by the minute clock without re-rendering the row. */
function RelativeTime({
  at,
  color,
  label,
  tooltip = null,
}: {
  at: number;
  color: string;
  label: string;
  /** Desktop tooltip, e.g. "Run age". */
  tooltip?: string | null;
}) {
  const now = useNow();
  const node = useRef<Text | null>(null);
  useEffect(() => setTooltip(node.current, tooltip), [tooltip]);
  return (
    <Text
      ref={node}
      selectable={false}
      accessibilityLabel={label}
      style={{ color, fontSize: 11, lineHeight: 16, fontVariant: ["tabular-nums"] }}
    >
      {relativeTime(at, now)}
    </Text>
  );
}

/** Compact per-status counts: a dot and a number each, done today with a check. */
function Counts({ counts, theme }: { counts: StatusCounts; theme: PluginTheme }) {
  const node = useRef<View | null>(null);
  const summary = countsSummary(counts);
  useEffect(() => setTooltip(node.current, summary), [summary]);
  const muted = theme.colors.foregroundMuted;
  return (
    <View
      ref={node}
      accessible
      accessibilityLabel={summary}
      style={{ flexDirection: "row", alignItems: "center", gap: 5, flexShrink: 0 }}
    >
      {countEntries(counts).map(({ kind, count }) => (
        <View key={kind} style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
          {kind === "doneToday" ? (
            <Icon name="Check" size={10} color={muted} />
          ) : (
            <View
              style={{
                width: 6,
                height: 6,
                borderRadius: 3,
                backgroundColor: dotStyle(kind, theme.colors).color,
              }}
            />
          )}
          <Text
            selectable={false}
            style={{ color: muted, fontSize: 11, lineHeight: 16, fontVariant: ["tabular-nums"] }}
          >
            {count}
          </Text>
        </View>
      ))}
    </View>
  );
}

const PR_GLYPH = 10;

/**
 * Glyph and `#N` for a workspace's pull request. On desktop it is its own target: pressing it
 * opens the PR without navigating, and hovering swaps the glyph for ExternalLink. On touch it is
 * part of the row; the PR opens from the menu.
 */
function PrBadge({
  pr,
  theme,
  pressable,
  number,
  words,
  highlight,
  lineHeight,
  onOpen,
}: {
  pr: PrInfo;
  theme: PluginTheme;
  pressable: boolean;
  /** Show `#N` beside the glyph. */
  number: boolean;
  /** Add the muted state word after `#N` (draft, merged, closed). */
  words: boolean;
  highlight: readonly string[] | null;
  lineHeight: number;
  onOpen(url: string): void;
}) {
  const node = useRef<View | null>(null);
  const [hovered, setHovered] = useState(false);
  const tooltip = prTooltip(pr);
  useEffect(() => setTooltip(node.current, tooltip), [tooltip, pressable]);
  const lit = pressable && hovered;
  const word = words ? prStateWord(pr.state) : null;
  const content = (
    <>
      {lit ? (
        <Icon name="ExternalLink" size={PR_GLYPH} color={theme.colors.foreground} />
      ) : (
        <Icon name={prGlyph(pr.state)} size={PR_GLYPH} color={prColor(pr.state, theme.colors)} />
      )}
      {number ? (
        <Text
          numberOfLines={1}
          selectable={false}
          style={{
            color: lit ? theme.colors.foreground : theme.colors.foregroundMuted,
            fontSize: 11,
            lineHeight,
          }}
        >
          <Highlighted text={`#${pr.number}`} terms={highlight} theme={theme} />
          {word ? ` ${word}` : null}
        </Text>
      ) : null}
    </>
  );
  const style = { flexDirection: "row", alignItems: "center", gap: 3, flexShrink: 0 } as const;
  if (!pressable)
    return (
      <View ref={node} style={style}>
        {content}
      </View>
    );
  return (
    <Pressable
      ref={node}
      accessibilityRole="link"
      accessibilityLabel={`Open pull request ${pr.number}`}
      focusable={false}
      hitSlop={4}
      onPress={() => onOpen(pr.url)}
      onHoverIn={() => setHovered(true)}
      onHoverOut={() => setHovered(false)}
      style={{ ...style, borderRadius: 3 }}
    >
      {content}
    </Pressable>
  );
}

/** Passed, failed or running checks; the tooltip spells out the counts. */
function CiGlyph({ ci, theme }: { ci: CiSummary; theme: PluginTheme }) {
  const node = useRef<View | null>(null);
  const tooltip = ciTooltip(ci);
  useEffect(() => setTooltip(node.current, tooltip), [tooltip]);
  return (
    <View ref={node} style={{ flexShrink: 0 }}>
      <Icon name={ciGlyph(ci.state)} size={PR_GLYPH} color={ciColor(ci.state, theme.colors)} />
    </View>
  );
}

export const Row = memo(function Row({
  row,
  selected,
  focused,
  tabbable,
  menuOpen,
  dragging,
  drop,
  editor,
  highlight,
  agentLines,
  counts,
  flash,
  busy = false,
  answering = null,
}: RowProps) {
  const env = useRowEnvironment();
  const { theme, compact, touch } = env;
  const [hovered, setHovered] = useState(false);
  const outer = useRef<View | null>(null);
  const button = useRef<View | null>(null);
  const editing = editor !== undefined;

  const draggable =
    env.dragEnabled && !editing && (row.kind === "folder" || row.kind === "project");
  const subject: DragSubject | null =
    row.kind === "folder"
      ? { kind: "folder", id: row.node.id }
      : row.kind === "project"
        ? { kind: "project", key: row.node.projectKey, folderId: row.node.folderId }
        : null;
  const subjectRef = useRef(subject);
  subjectRef.current = subject;
  const folderId = row.kind === "folder" ? row.node.id : null;

  useEffect(() => {
    if (!draggable) return;
    return attachDragSource(outer.current, {
      payload: row.key,
      onStart: () => {
        if (subjectRef.current) env.dragStart(subjectRef.current, row.key);
      },
      onEnd: env.dragEnd,
    });
  }, [draggable, env, row.key]);

  useEffect(() => {
    if (!env.dragEnabled || folderId === null) return;
    return attachDropTarget(outer.current, {
      verdict: () => env.dropVerdict(folderId),
      onOver: (verdict) => env.dropOver(row.key, verdict),
      onLeave: () => env.dropLeave(row.key),
      onDrop: () => env.drop(folderId),
    });
  }, [env, folderId, row.key]);

  // Catch up's Gone rows have no menu.
  const inert = row.kind === "workspace" && row.node.queue?.gone === true;
  const showKebab = !editing && !inert && (touch || hovered || focused || menuOpen);
  const showArchive = showsHoverArchive(
    { kind: row.kind, queue: row.kind === "workspace" && row.node.queue !== undefined },
    { touch, hovered, editing },
  );
  // Room the hover buttons take at the end of the title line: the ⋯ is 22 wide at 4 from the
  // edge, the Archive button 22 wide at 30.
  const buttonRoom = compact || !showKebab ? 0 : showArchive ? ARCHIVE_RIGHT + 22 - 8 : 18;
  let background: string | undefined;
  if (drop === "ok" || flash) background = theme.colors.surface2;
  else if (selected) background = theme.colors.surface2;
  else if (!compact && (hovered || focused || menuOpen)) background = theme.colors.surface1;

  let border = "transparent";
  if (drop === "ok" || flash) border = theme.colors.accent;
  else if (drop === "bad") border = theme.colors.statusDanger;
  else if (focused && !compact) border = theme.colors.accent;

  const workspace = row.kind === "workspace" ? row.node : null;
  const section = row.kind === "section" ? row.node : null;
  const pr = usePr(workspace?.workspaceKey ?? null);
  const detail = workspace?.detail ?? null;
  const queue = workspace?.queue ?? null;
  // One line per workspace: Display → Compact, desktop only. Request rows keep their text.
  const dense = workspace !== null && env.dense && !queue?.fixed;
  // Compact queue rows drop lines 2 and 3; their text becomes the tooltip.
  const queueTooltip = dense && queue && !touch ? queue.tooltip : null;
  const rowTooltip = queueTooltip ?? (section?.tooltip && !touch ? section.tooltip : null);
  useEffect(() => setTooltip(outer.current, rowTooltip), [rowTooltip]);
  const twoLines = workspace !== null && !dense;
  const muted = theme.colors.foregroundMuted;
  const fade = workspace?.dim || queue?.seen ? 0.45 : 1;

  const chevron = row.expandable ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={row.expanded ? "Collapse" : "Expand"}
      focusable={false}
      hitSlop={6}
      onPress={() => env.toggle(row)}
      style={{ width: 10, height: 16, marginRight: 4, alignItems: "center", justifyContent: "center" }}
    >
      <View style={{ transform: [{ rotate: row.expanded ? "90deg" : "0deg" }] }}>
        <Icon name="ChevronRight" size={12} color={muted} />
      </View>
    </Pressable>
  ) : (
    <View style={{ width: 10, marginRight: 4 }} />
  );

  let lead: ReactNode;
  if (row.kind === "folder")
    lead = <Icon name={row.expanded ? "FolderOpen" : "Folder"} size={14} color={muted} />;
  else if (row.kind === "project")
    lead = <Avatar name={row.node.name} seed={row.node.projectKey} theme={theme} />;
  else if (row.kind === "section") {
    const header = row.node;
    lead = header.fold ? null : header.projectKey !== null ? (
        <Avatar name={header.label} seed={header.projectKey} theme={theme} />
      ) : (
        <Icon
          name={header.icon}
          size={13}
          color={header.tone && header.tone !== "done" ? dotStyle(header.tone, theme.colors).color : muted}
        />
      );
  }
  else if (queue?.lead)
    lead = <Icon name={queue.lead.icon} size={13} color={dotStyle(queue.lead.tone, theme.colors).color} />;
  else
    lead = (
      <StatusDot
        indicator={row.node.indicator}
        theme={theme}
        label={row.node.indicatorLabel}
      />
    );

  const showPin =
    (row.kind === "folder" && row.node.pinned) || (workspace?.pinned && !detail?.hidePin);
  const inline = dense ? (detail ? detail.inline : workspace?.branch) : null;
  const inlineWorker = dense && !!detail?.workerOf;
  const inlineWorkers =
    dense && workspace && workspace.workers.length > 0
      ? plural(workspace.workers.length, "worker")
      : null;
  const since = detail?.since ?? null;
  const time =
    since !== null && detail ? (
      <RelativeTime
        at={since}
        color={muted}
        label={
          detail.sinceKind === "status"
            ? "time in this status"
            : detail.sinceKind === "age"
              ? "run age"
              : "since last activity"
        }
        tooltip={detail.sinceKind === "age" && !touch ? "Run age" : null}
      />
    ) : null;
  const actionButton =
    queue?.action ? (
      <ActionButton
        label={queue.action.label}
        icon={queue.action.icon}
        kind={queue.action.kind}
        theme={theme}
        touch={touch}
        busy={busy}
        iconOnly={"iconOnly" in queue.action}
        onPress={() => {
          if (queue.action) env.action(row, queue.action);
        }}
      />
    ) : null;
  const headerAction = section?.action && row.expanded ? section.action : null;
  const headerButton = headerAction ? (
    <View style={{ marginLeft: "auto", paddingLeft: 6, flexShrink: 0 }}>
      <ActionButton
        label={headerAction.label}
        icon={headerAction.icon}
        kind={headerAction.kind}
        theme={theme}
        touch={touch}
        busy={busy}
        onPress={() => env.action(row, headerAction)}
      />
    </View>
  ) : null;
  /** A queue row's line parts; Compact keeps only the glyphs. */
  const queueParts = (parts: readonly LinePart[], compactLine: boolean) =>
    parts.map((part, index) => {
      if (part.kind === "pr")
        return (
          <PrBadge
            key={index}
            pr={part.pr}
            theme={theme}
            pressable={!touch}
            number={!compactLine || (highlight !== null && prNumberMatches(part.pr, highlight))}
            words={part.words && !compactLine}
            highlight={highlight}
            lineHeight={compactLine ? 16 : 14}
            onOpen={env.openPr}
          />
        );
      if (compactLine && part.kind !== "glyph") return null;
      return (
        <LinePiece
          key={index}
          part={part}
          theme={theme}
          lineHeight={compactLine ? 16 : 14}
          iconOnly={compactLine}
        />
      );
    });
  // Time, then the trailing action, at the end of the title line. Touch puts the action below.
  const queueEnd = queue ? (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
        flexShrink: 0,
        marginLeft: "auto",
        paddingLeft: 6,
        marginRight: !compact && showKebab && (dense || !queue.action) ? 18 : 0,
      }}
    >
      {dense ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
          {queueParts(queue.line2, true)}
        </View>
      ) : null}
      {time}
      {touch ? null : actionButton}
    </View>
  ) : null;

  const label = (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        minWidth: 0,
        minHeight: queue?.action && !dense ? (touch ? 28 : 20) : undefined,
      }}
    >
      <Text
        numberOfLines={1}
        selectable={false}
        style={
          section?.fold
            ? { flexShrink: 1, color: muted, fontSize: 11, lineHeight: 16 }
            : section
            ? {
                flexShrink: 1,
                color: hovered || focused ? theme.colors.foreground : muted,
                fontSize: 11,
                lineHeight: 16,
                fontWeight: "600",
                letterSpacing: 0.2,
              }
            : {
                flexShrink: 1,
                color: queue?.gone ? muted : theme.colors.foreground,
                fontSize: 12,
                lineHeight: 16,
                fontWeight: row.kind === "folder" || queue?.strong ? "500" : "400",
                ...(queue?.gone ? { textDecorationLine: "line-through" as const } : {}),
              }
        }
      >
        <Highlighted text={queue?.title ?? rowName(row)} terms={highlight} theme={theme} />
      </Text>
      {showPin ? <Icon name="Pin" size={11} color={muted} /> : null}
      {inlineWorker ? <Icon name="CornerDownRight" size={10} color={muted} /> : null}
      {inline || inlineWorkers ? (
        <Text
          numberOfLines={1}
          selectable={false}
          style={{ flexShrink: 10, minWidth: 0, color: muted, fontSize: 11, lineHeight: 16 }}
        >
          {inline ? <Highlighted text={inline} terms={highlight} theme={theme} /> : null}
          {inlineWorkers ? `${inline ? " · " : ""}${inlineWorkers}` : null}
        </Text>
      ) : null}
      {queueEnd}
      {headerButton}
    </View>
  );

  const secondaryText = { flexShrink: 1, color: muted, fontSize: 11, lineHeight: 14 } as const;
  const separator = (
    <Text selectable={false} style={{ color: muted, fontSize: 11, lineHeight: 14, flexShrink: 0 }}>
      ·
    </Text>
  );
  /** Branch or context · PR badge · CI glyph, the order of Paseo's own meta line. */
  const prMeta = (after: boolean) =>
    pr ? (
      <>
        {after ? separator : null}
        <PrBadge
          pr={pr}
          theme={theme}
          pressable={!touch}
          number
          words
          highlight={highlight}
          lineHeight={14}
          onOpen={env.openPr}
        />
        {pr.ci ? (
          <>
            {separator}
            <CiGlyph ci={pr.ci} theme={theme} />
          </>
        ) : null}
      </>
    ) : null;
  let secondary: ReactNode = null;
  if (queue && twoLines) {
    const actions = queue.actions ?? [];
    secondary = (
      <>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, minWidth: 0 }}>
          {detail?.workerOf ? <Icon name="CornerDownRight" size={10} color={muted} /> : null}
          {queue.chip ? <Chip label={queue.chip} theme={theme} /> : null}
          {queueParts(queue.line2, false)}
        </View>
        {queue.bar ? <RunBar bar={queue.bar} theme={theme} /> : null}
        {queue.excerpt ? <Excerpt excerpt={queue.excerpt} theme={theme} touch={touch} /> : null}
        {queue.line3 ? (
          <Text
            numberOfLines={1}
            selectable={false}
            style={{ ...secondaryText, color: toneColor(queue.line3.tone, theme) }}
          >
            {queue.line3.text}
          </Text>
        ) : null}
        {queue.line3Parts ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3, minWidth: 0 }}>
            {queueParts(queue.line3Parts, false)}
          </View>
        ) : null}
        {actions.length > 0 ? (
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4, marginBottom: 2 }}
          >
            {actions.map((action, index) => (
              <ActionButton
                key={index}
                label={action.label}
                icon={action.icon}
                kind={action.kind}
                theme={theme}
                touch={touch}
                busy={
                  (answering !== null && !answering.done && answering.index === index) ||
                  (busy && action.id === "archiveRun")
                }
                disabled={busy || answering !== null}
                onPress={() => env.action(row, action)}
              />
            ))}
          </View>
        ) : null}
        {touch && actionButton ? (
          <View
            style={{ flexDirection: "row", flexWrap: "wrap", gap: 4, marginTop: 4, marginBottom: 2 }}
          >
            {actionButton}
          </View>
        ) : null}
      </>
    );
  } else if (workspace && twoLines) {
    const extras: string[] = [];
    if (workspace.workers.length > 0) extras.push(plural(workspace.workers.length, "worker"));
    const worker = detail?.workerOf ? (
      <Icon name="CornerDownRight" size={10} color={muted} />
    ) : null;
    secondary =
      detail && detail.context !== null ? (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, minWidth: 0 }}>
          {worker}
          <Text numberOfLines={1} selectable={false} style={secondaryText}>
            <Highlighted text={detail.context} terms={highlight} theme={theme} />
            {extras.length > 0 ? ` · ${extras.join(" · ")}` : null}
          </Text>
          {prMeta(true)}
        </View>
      ) : (
        <View style={{ flexDirection: "row", alignItems: "center", gap: 3, minWidth: 0 }}>
          {worker}
          {workspace.projectName ? (
            <Text numberOfLines={1} selectable={false} style={secondaryText}>
              {workspace.projectName} ·
            </Text>
          ) : null}
          {workspace.branch ? <Icon name="GitBranch" size={10} color={muted} /> : null}
          <Text numberOfLines={1} selectable={false} style={secondaryText}>
            {workspace.branch ? (
              <Highlighted text={workspace.branch} terms={highlight} theme={theme} />
            ) : null}
            {extras.length > 0 ? `${workspace.branch ? " · " : ""}${extras.join(" · ")}` : null}
          </Text>
          {/* The project name already ends with its own separator. */}
          {prMeta(!!workspace.branch || extras.length > 0)}
        </View>
      );
  }
  const agentText = agentLines?.map((title) => (
    <View key={title} style={{ flexDirection: "row", alignItems: "center", gap: 3, minWidth: 0 }}>
      <Icon name="Bot" size={10} color={muted} />
      <Text numberOfLines={1} selectable={false} style={secondaryText}>
        <Highlighted text={title} terms={highlight} theme={theme} />
      </Text>
    </View>
  ));

  let count: number | null = null;
  if (row.kind === "folder") count = row.node.projectCount;
  else if (row.kind === "project") count = row.node.workspaceCount;
  else if (section && !section.fold) count = section.count;
  const showCounts = counts !== null && countEntries(counts).length > 0;
  // Compact: PR state then CI, no words; `#N` only while the query matches it.
  const prMini =
    dense && pr && !queue ? (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4, flexShrink: 0 }}>
        <PrBadge
          pr={pr}
          theme={theme}
          pressable={!touch}
          number={highlight !== null && prNumberMatches(pr, highlight)}
          words={false}
          highlight={highlight}
          lineHeight={16}
          onOpen={env.openPr}
        />
        {pr.ci ? <CiGlyph ci={pr.ci} theme={theme} /> : null}
      </View>
    ) : null;

  // Queue rows show their time on the title line.
  const trailTime = queue ? null : time;
  const trail =
    showCounts || row.aggregate || count !== null || trailTime || prMini ? (
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          marginLeft: 8,
          height: 16,
          flexShrink: 0,
          // Leave room for the hover buttons so they never cover the count.
          marginRight: buttonRoom,
        }}
      >
        {prMini}
        {showCounts && counts ? (
          <Counts counts={counts} theme={theme} />
        ) : (
          <>
            {row.aggregate ? (
              <StatusDot indicator={row.aggregate} theme={theme} label={null} aggregate />
            ) : null}
            {count !== null ? (
              <Text selectable={false} style={{ color: muted, fontSize: 11, lineHeight: 16 }}>
                {count}
              </Text>
            ) : null}
          </>
        )}
        {trailTime}
      </View>
    ) : null;

  const archiveButton = showArchive ? (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`Archive ${rowName(row)}`}
      focusable={false}
      onPress={() => env.archive(row)}
      style={(state) => ({
        position: "absolute",
        right: ARCHIVE_RIGHT,
        top: twoLines ? 8 : dense ? 1 : 2,
        width: 22,
        height: 22,
        borderRadius: 5,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor:
          (state as { hovered?: boolean }).hovered || state.pressed
            ? theme.colors.surface2
            : background,
      })}
    >
      <Icon name="Archive" size={14} color={muted} />
    </Pressable>
  ) : null;

  const kebab = showKebab ? (
    <Pressable
      ref={button}
      accessibilityRole="button"
      accessibilityLabel={`More actions for ${rowName(row)}`}
      focusable={false}
      onPress={() => env.openMenuFromButton(row, button.current)}
      // react-native-web adds `hovered` to the pressable state.
      style={(state) => ({
        width: compact ? 28 : 22,
        height: compact ? 28 : 22,
        marginRight: compact ? -8 : 0,
        marginLeft: compact ? 4 : 0,
        borderRadius: 5,
        alignItems: "center",
        justifyContent: "center",
        backgroundColor:
          (state as { hovered?: boolean }).hovered || state.pressed
            ? theme.colors.surface2
            : background,
        ...(compact
          ? {}
          : queue?.action && twoLines
            ? // The action sits where the ⋯ would; put the ⋯ at the bottom instead.
              { position: "absolute", right: 4, bottom: 2 }
            : { position: "absolute", right: 4, top: twoLines ? 8 : dense ? 1 : 2 }),
      })}
    >
      <Icon name="Ellipsis" size={14} color={muted} />
    </Pressable>
  ) : null;

  return (
    <View
      ref={(node) => {
        outer.current = node;
        env.register(row.key, node);
      }}
      collapsable={false}
      {...(inert
        ? blockContextMenuProps()
        : editing
          ? {}
          : contextMenuProps((point) => env.openMenuAtPoint(row, point)))}
      style={{ opacity: dragging ? 0.45 : 1 }}
    >
      {row.guides.map((depth) => (
        <View
          key={depth}
          pointerEvents="none"
          style={{
            position: "absolute",
            left: PAD + depth * INDENT + 5,
            top: 0,
            bottom: 0,
            width: 1,
            backgroundColor: muted,
            opacity: 0.28,
          }}
        />
      ))}
      <Pressable
        ref={(node) => env.register(`focus:${row.key}`, node)}
        accessibilityRole="button"
        accessibilityLabel={accessibleLabel(row, agentLines, showCounts ? counts : null, pr)}
        accessibilityState={{
          expanded: row.expandable ? row.expanded : undefined,
          selected,
        }}
        focusable={tabbable}
        disabled={editing}
        onFocus={() => env.focused(row.key)}
        onBlur={() => env.blurred(row.key)}
        onPress={() => env.press(row)}
        onLongPress={touch && !inert ? () => env.longPress(row) : undefined}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={{
          flexDirection: "row",
          alignItems: twoLines && !editing ? "flex-start" : "center",
          minHeight: compact ? 40 : dense ? 24 : 28,
          marginTop: section && row.parentKey === null && !compact ? 2 : 0,
          paddingLeft: PAD + row.depth * INDENT,
          paddingRight: compact ? 12 : 8,
          paddingVertical: twoLines ? (compact ? 6 : 4) : 0,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: border,
          backgroundColor: background,
          // A plain outline would double the focus ring we draw.
          ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
        }}
      >
        {selected ? (
          <View
            pointerEvents="none"
            style={{
              position: "absolute",
              left: 0,
              top: 4,
              bottom: 4,
              width: 2,
              borderRadius: 1,
              backgroundColor: theme.colors.accent,
            }}
          />
        ) : null}
        {chevron}
        <View
          style={{
            width: 14,
            height: 16,
            marginRight: 8,
            alignItems: "center",
            justifyContent: "center",
            opacity: fade,
          }}
        >
          {lead}
        </View>
        <View style={{ flex: 1, minWidth: 0, opacity: fade }}>
          {editing ? editor : label}
          {secondary}
          {agentText}
        </View>
        {editing ? null : trail}
        {/* A row with nothing trailing keeps its title clear of the hover buttons too. */}
        {showArchive && !trail ? <View style={{ width: buttonRoom, flexShrink: 0 }} /> : null}
        {archiveButton}
        {kebab}
      </Pressable>
    </View>
  );
});

const BAR_HEIGHT = 4;

/** A run's progress: one segment per status, width by count, at least 3 px; done faded. */
function RunBar({
  bar,
  theme,
}: {
  bar: NonNullable<QueueRow["bar"]>;
  theme: PluginTheme;
}) {
  return (
    <View
      accessible
      accessibilityRole="image"
      accessibilityLabel={bar.label}
      style={{
        flexDirection: "row",
        gap: 1,
        height: BAR_HEIGHT,
        marginTop: 5,
        marginBottom: 3,
        borderRadius: BAR_HEIGHT / 2,
        overflow: "hidden",
        backgroundColor: theme.colors.surface2,
      }}
    >
      {bar.segments.map((segment) => (
        <View
          key={segment.indicator}
          style={{
            flexGrow: segment.count,
            flexShrink: 1,
            flexBasis: 0,
            minWidth: 3,
            backgroundColor: dotStyle(segment.indicator, theme.colors).color,
            opacity: segment.indicator === "done" ? 0.45 : 1,
          }}
        />
      ))}
    </View>
  );
}

/** A small tag before a queue row's second line, e.g. `plan`. */
function Chip({ label, theme }: { label: string; theme: PluginTheme }) {
  return (
    <View
      style={{
        flexShrink: 0,
        paddingHorizontal: 4,
        borderRadius: 3,
        borderWidth: 1,
        borderColor: theme.colors.border,
      }}
    >
      <Text selectable={false} style={{ color: theme.colors.foregroundMuted, fontSize: 10, lineHeight: 12 }}>
        {label}
      </Text>
    </View>
  );
}

const MONO = Platform.select({
  web: "ui-monospace, SFMono-Regular, Menlo, monospace",
  ios: "Menlo",
  default: "monospace",
});

/** A boxed excerpt, two lines at most; the desktop tooltip holds the whole text. */
function Excerpt({
  excerpt,
  theme,
  touch,
}: {
  excerpt: { text: string; mono: boolean; tone: Tone | null };
  theme: PluginTheme;
  touch: boolean;
}) {
  const node = useRef<View | null>(null);
  const tooltip = touch ? null : excerpt.text;
  useEffect(() => setTooltip(node.current, tooltip), [tooltip]);
  return (
    <View
      ref={node}
      style={{
        marginTop: 3,
        marginBottom: 1,
        paddingVertical: 3,
        paddingHorizontal: 6,
        borderRadius: 4,
        backgroundColor: theme.colors.surface1,
      }}
    >
      <Text
        numberOfLines={2}
        selectable={false}
        style={{
          color: excerpt.tone ? toneColor(excerpt.tone, theme) : theme.colors.foreground,
          fontSize: 11,
          lineHeight: 15,
          ...(excerpt.mono ? { fontFamily: MONO } : {}),
        }}
      >
        {excerpt.text}
      </Text>
    </View>
  );
}

/** The "Folders" rule between Focus sections and the folder tree. */
export function Divider({ label, theme }: { label: string; theme: PluginTheme }) {
  return (
    <View
      accessibilityRole="header"
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        height: 22,
        marginTop: 6,
        paddingLeft: PAD,
        paddingRight: 8,
      }}
    >
      <Text
        selectable={false}
        style={{ color: theme.colors.foregroundMuted, fontSize: 11, fontWeight: "600", letterSpacing: 0.2 }}
      >
        {label}
      </Text>
      <View style={{ flex: 1, height: 1, backgroundColor: theme.colors.border }} />
    </View>
  );
}

/** "Empty folder" / "No active workspaces" inside an expanded row. */
export function EmptyRow({
  depth,
  label,
  theme,
}: {
  depth: number;
  label: string;
  theme: PluginTheme;
}) {
  const style = useMemo(
    () => ({
      paddingVertical: 6,
      paddingRight: 12,
      paddingLeft: PAD + depth * INDENT + 14,
      color: theme.colors.foregroundMuted,
      fontSize: 11,
    }),
    [depth, theme],
  );
  return (
    <Text selectable={false} style={style}>
      {label}
    </Text>
  );
}
