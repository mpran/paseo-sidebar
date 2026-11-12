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
import { highlightSegments } from "../shared/search";
import { type Indicator, dotStyle } from "../shared/status";
import type { TreeRow } from "../shared/tree";
import {
  type ContextMenuPoint,
  type DropVerdict,
  attachDragSource,
  attachDropTarget,
  contextMenuProps,
} from "./web";

export const INDENT = 14;
const PAD = 12;

type NodeRow = Exclude<TreeRow, { kind: "empty" }>;

/** Stable callbacks and shared values every row reads. */
export interface RowEnvironment {
  theme: PluginTheme;
  compact: boolean;
  /** Touch menus: ⋯ always shown, long-press opens the menu. */
  touch: boolean;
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
}

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function accessibleLabel(row: NodeRow, agentLines: readonly string[] | null): string {
  const status = row.aggregate ? `, ${row.aggregate.replace("_", " ")} inside` : "";
  switch (row.kind) {
    case "folder":
      return `${row.node.name}, folder, ${plural(row.node.projectCount, "project")}${row.node.pinned ? ", pinned" : ""}${status}`;
    case "project":
      return `${row.node.name}, project, ${plural(row.node.workspaceCount, "workspace")}${status}`;
    case "workspace": {
      const node = row.node;
      const parts = [node.title, node.indicatorLabel ?? node.indicator];
      if (node.branch) parts.push(`branch ${node.branch}`);
      if (node.projectName) parts.push(`project ${node.projectName}`);
      if (node.pinned) parts.push("pinned");
      if (node.workers.length > 0) parts.push(plural(node.workers.length, "worker"));
      for (const title of agentLines ?? []) parts.push(`agent ${title}`);
      return parts.join(", ") + status;
    }
    case "section":
      return `${row.node.label}, ${plural(row.node.count, "workspace")}`;
  }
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

  const showKebab = !editing && (touch || hovered || focused || menuOpen);
  let background: string | undefined;
  if (drop === "ok") background = theme.colors.surface2;
  else if (selected) background = theme.colors.surface2;
  else if (!compact && (hovered || focused || menuOpen)) background = theme.colors.surface1;

  let border = "transparent";
  if (drop === "ok") border = theme.colors.accent;
  else if (drop === "bad") border = theme.colors.statusDanger;
  else if (focused && !compact) border = theme.colors.accent;

  const workspace = row.kind === "workspace" ? row.node : null;
  const muted = theme.colors.foregroundMuted;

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
  else if (row.kind === "section") lead = <Icon name={row.node.icon} size={13} color={muted} />;
  else
    lead = (
      <StatusDot
        indicator={row.node.indicator}
        theme={theme}
        label={row.node.indicatorLabel}
      />
    );

  const label = (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4, minWidth: 0 }}>
      <Text
        numberOfLines={1}
        selectable={false}
        style={{
          flexShrink: 1,
          color: theme.colors.foreground,
          fontSize: 12,
          lineHeight: 16,
          fontWeight: row.kind === "folder" ? "500" : "400",
        }}
      >
        <Highlighted text={rowName(row)} terms={highlight} theme={theme} />
      </Text>
      {(row.kind === "folder" && row.node.pinned) || workspace?.pinned ? (
        <Icon name="Pin" size={11} color={muted} />
      ) : null}
    </View>
  );

  let secondary: ReactNode = null;
  if (workspace) {
    const extras: string[] = [];
    if (workspace.workers.length > 0) extras.push(plural(workspace.workers.length, "worker"));
    secondary = (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 3, minWidth: 0 }}>
        {workspace.projectName ? (
          <Text
            numberOfLines={1}
            selectable={false}
            style={{ flexShrink: 1, color: muted, fontSize: 11, lineHeight: 14 }}
          >
            {workspace.projectName} ·
          </Text>
        ) : null}
        {workspace.branch ? <Icon name="GitBranch" size={10} color={muted} /> : null}
        <Text
          numberOfLines={1}
          selectable={false}
          style={{ flexShrink: 1, color: muted, fontSize: 11, lineHeight: 14 }}
        >
          {workspace.branch ? (
            <Highlighted text={workspace.branch} terms={highlight} theme={theme} />
          ) : null}
          {extras.length > 0 ? `${workspace.branch ? " · " : ""}${extras.join(" · ")}` : null}
        </Text>
      </View>
    );
  }
  const agentText = agentLines?.map((title) => (
    <View key={title} style={{ flexDirection: "row", alignItems: "center", gap: 3, minWidth: 0 }}>
      <Icon name="Bot" size={10} color={muted} />
      <Text
        numberOfLines={1}
        selectable={false}
        style={{ flexShrink: 1, color: muted, fontSize: 11, lineHeight: 14 }}
      >
        <Highlighted text={title} terms={highlight} theme={theme} />
      </Text>
    </View>
  ));

  let count: number | null = null;
  if (row.kind === "folder") count = row.node.projectCount;
  else if (row.kind === "project") count = row.node.workspaceCount;

  const trail =
    row.aggregate || count !== null ? (
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 6,
          marginLeft: 8,
          height: 16,
          // Leave room for the hover ⋯ so it never covers the count.
          marginRight: !compact && showKebab ? 18 : 0,
        }}
      >
        {row.aggregate ? (
          <StatusDot indicator={row.aggregate} theme={theme} label={null} aggregate />
        ) : null}
        {count !== null ? (
          <Text selectable={false} style={{ color: muted, fontSize: 11, lineHeight: 16 }}>
            {count}
          </Text>
        ) : null}
      </View>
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
        ...(compact ? {} : { position: "absolute", right: 4, top: workspace ? 8 : 2 }),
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
      {...(editing ? {} : contextMenuProps((point) => env.openMenuAtPoint(row, point)))}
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
        accessibilityLabel={accessibleLabel(row, agentLines)}
        accessibilityState={{
          expanded: row.expandable ? row.expanded : undefined,
          selected,
        }}
        focusable={tabbable}
        disabled={editing}
        onFocus={() => env.focused(row.key)}
        onBlur={() => env.blurred(row.key)}
        onPress={() => env.press(row)}
        onLongPress={touch ? () => env.longPress(row) : undefined}
        onHoverIn={() => setHovered(true)}
        onHoverOut={() => setHovered(false)}
        style={{
          flexDirection: "row",
          alignItems: workspace && !editing ? "flex-start" : "center",
          minHeight: compact ? 40 : 28,
          paddingLeft: PAD + row.depth * INDENT,
          paddingRight: compact ? 12 : 8,
          paddingVertical: workspace ? (compact ? 6 : 4) : 0,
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
          }}
        >
          {lead}
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          {editing ? editor : label}
          {secondary}
          {agentText}
        </View>
        {editing ? null : trail}
        {kebab}
      </Pressable>
    </View>
  );
});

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
