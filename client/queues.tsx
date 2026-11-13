import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useEffect, useRef } from "react";
import { ActivityIndicator, Platform, Pressable, Text, View } from "react-native";
import type { ActionKind, LinePart, Tone } from "../shared/queues";
import { setTooltip } from "./web";

// Pieces the queue modes share: the summary strip, action buttons, gates and empty states.

export function toneColor(tone: Tone | null, theme: PluginTheme): string {
  switch (tone) {
    case "success":
      return theme.colors.statusSuccess;
    case "danger":
      return theme.colors.statusDanger;
    case "warning":
      return theme.colors.statusWarning;
    default:
      return theme.colors.foregroundMuted;
  }
}

const GLYPH = 10;

/** A gate glyph, a size or a text piece of a queue row's second line. The PR badge is the row's. */
export function LinePiece({
  part,
  theme,
  lineHeight,
  iconOnly = false,
}: {
  part: Exclude<LinePart, { kind: "pr" }>;
  theme: PluginTheme;
  lineHeight: number;
  /** Compact: the glyph without its text. */
  iconOnly?: boolean;
}) {
  const node = useRef<View | null>(null);
  const tooltip = part.kind === "glyph" || part.kind === "size" ? part.tooltip : null;
  useEffect(() => setTooltip(node.current, tooltip), [tooltip]);
  const muted = theme.colors.foregroundMuted;
  const small = { fontSize: 11, lineHeight } as const;
  switch (part.kind) {
    case "glyph": {
      const color = toneColor(part.tone, theme);
      return (
        <View
          ref={node}
          accessible
          accessibilityLabel={part.tooltip}
          style={{ flexDirection: "row", alignItems: "center", gap: 2, flexShrink: 0 }}
        >
          <Icon name={part.icon} size={GLYPH} color={color} />
          {part.text !== null && !iconOnly ? (
            <Text selectable={false} style={{ ...small, color, fontVariant: ["tabular-nums"] }}>
              {part.text}
            </Text>
          ) : null}
        </View>
      );
    }
    case "size":
      return (
        <View ref={node} accessible accessibilityLabel={part.tooltip} style={{ flexShrink: 0 }}>
          <Text selectable={false} style={{ ...small, fontVariant: ["tabular-nums"] }}>
            <Text style={{ color: theme.colors.statusSuccess }}>+{part.additions}</Text>{" "}
            <Text style={{ color: theme.colors.statusDanger }}>−{part.deletions}</Text>
          </Text>
        </View>
      );
    case "text":
      return (
        <Text
          numberOfLines={1}
          selectable={false}
          style={{ ...small, flexShrink: 1, minWidth: 0, color: toneColor(part.tone, theme) }}
        >
          {part.text}
        </Text>
      );
    case "separator":
      return (
        <Text selectable={false} style={{ ...small, flexShrink: 0, color: muted }}>
          ·
        </Text>
      );
  }
}

/**
 * A row or header action. 20 px tall on desktop, 28 on touch. While its call runs it shows a
 * spinner; `disabled` greys out every button on the row meanwhile. Pressing it never opens the row.
 */
export function ActionButton({
  label,
  icon,
  kind,
  theme,
  touch,
  busy = false,
  disabled = false,
  iconOnly = false,
  onPress,
}: {
  label: string;
  icon: string | null;
  kind: ActionKind;
  theme: PluginTheme;
  touch: boolean;
  busy?: boolean;
  disabled?: boolean;
  /** Just the icon; the label is the accessible name and the desktop tooltip. */
  iconOnly?: boolean;
  onPress(): void;
}) {
  const node = useRef<View | null>(null);
  const tooltip = iconOnly && !touch ? label : null;
  useEffect(() => setTooltip(node.current, tooltip), [tooltip]);
  const { colors } = theme;
  const text =
    kind === "primary"
      ? colors.accentForeground
      : kind === "danger"
        ? colors.statusDanger
        : kind === "ghost"
          ? colors.foregroundMuted
          : colors.foreground;
  const off = disabled || busy;
  return (
    <Pressable
      ref={node}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={(state) => {
        const { hovered, focused } = state as { hovered?: boolean; focused?: boolean };
        const lit = (hovered || state.pressed) && !off;
        return {
          flexDirection: "row",
          alignItems: "center",
          gap: 4,
          flexShrink: 0,
          height: touch ? 28 : 20,
          paddingHorizontal: iconOnly ? (touch ? 7 : 4) : touch ? 10 : 7,
          borderRadius: 5,
          borderWidth: 1,
          borderColor: focused
            ? colors.accent
            : kind === "primary"
              ? colors.accent
              : kind === "ghost"
                ? "transparent"
                : colors.border,
          backgroundColor:
            kind === "primary"
              ? colors.accent
              : lit
                ? colors.surface2
                : kind === "ghost"
                  ? undefined
                  : colors.surface1,
          opacity: disabled && !busy ? 0.5 : lit && kind === "primary" ? 0.88 : 1,
          ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
        };
      }}
    >
      {busy ? (
        // Numeric sizes are web and Android only; iOS takes "small".
        <ActivityIndicator size={Platform.OS === "ios" ? "small" : 11} color={text} />
      ) : icon ? (
        <Icon name={icon} size={11} color={text} />
      ) : null}
      {iconOnly ? null : (
        <Text selectable={false} style={{ color: text, fontSize: 11, lineHeight: 14 }}>
          {label}
        </Text>
      )}
    </Pressable>
  );
}

/** The muted one-line summary under search, with an optional trailing button. Hidden when empty. */
export function Strip({
  text,
  theme,
  touch = false,
  action = null,
}: {
  text: string;
  theme: PluginTheme;
  touch?: boolean;
  action?: { label: string; icon: string; onPress(): void } | null;
}) {
  if (text === "") return null;
  return (
    <View
      accessibilityRole="summary"
      style={{
        minHeight: 26,
        marginTop: 2,
        marginHorizontal: 4,
        paddingLeft: 12,
        paddingRight: 8,
        flexDirection: "row",
        alignItems: "center",
        gap: 6,
      }}
    >
      <Text
        numberOfLines={1}
        selectable={false}
        style={{ flexShrink: 1, minWidth: 0, color: theme.colors.foregroundMuted, fontSize: 11 }}
      >
        {text}
      </Text>
      {action ? (
        <View style={{ marginLeft: "auto" }}>
          <ActionButton
            label={action.label}
            icon={action.icon}
            kind="default"
            theme={theme}
            touch={touch}
            onPress={action.onPress}
          />
        </View>
      ) : null}
    </View>
  );
}

/** A queue's empty state: a title and an optional muted body, centred. */
export function QueueEmpty({
  title,
  body,
  theme,
}: {
  title: string;
  body: string | null;
  theme: PluginTheme;
}) {
  return (
    <View
      accessible
      accessibilityLabel={body ? `${title}. ${body}` : title}
      style={{ paddingVertical: 28, paddingHorizontal: 16, alignItems: "center", gap: 2 }}
    >
      <Text
        style={{
          color: theme.colors.foreground,
          fontSize: 12,
          lineHeight: 17,
          fontWeight: "500",
          textAlign: "center",
        }}
      >
        {title}
      </Text>
      {body ? (
        <Text
          style={{
            color: theme.colors.foregroundMuted,
            fontSize: 12,
            lineHeight: 17,
            textAlign: "center",
          }}
        >
          {body}
        </Text>
      ) : null}
    </View>
  );
}

/** A muted note under a queue's list, e.g. what Cleanup leaves out. */
export function QueueFooter({ text, theme }: { text: string; theme: PluginTheme }) {
  return (
    <View style={{ paddingTop: 10, paddingBottom: 4, paddingHorizontal: 12 }}>
      <Text style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 15 }}>{text}</Text>
    </View>
  );
}
