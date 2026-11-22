import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, ScrollView, TextInput } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Platform, Pressable, Text, View } from "react-native";
import { type Rect, type Size, placeAtAnchor, placeAtPoint } from "../shared/geometry";
import type { LabelChoice } from "../shared/labels";
import type { ChoiceEntry, MenuAction, MenuEntry } from "../shared/menu-items";
import type { FolderOption } from "../shared/tree";
import { focusNode, keyDownProps, watchDismiss } from "./web";

/** Where a popover opens, in the view's own coordinates. */
export type Anchor = { kind: "point"; x: number; y: number } | ({ kind: "rect" } & Rect);

const noOutline = Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {};

/**
 * A popover inside the view: measured first, then placed at the cursor or below its button and
 * clamped to the view. Escape, an outside press or a scroll closes it.
 */
export function Popover({
  anchor,
  bounds,
  theme,
  width,
  label,
  onClose,
  children,
}: {
  anchor: Anchor;
  bounds: Size;
  theme: PluginTheme;
  width?: number;
  label: string;
  onClose(): void;
  children: ReactNode;
}) {
  const node = useRef<View | null>(null);
  const [size, setSize] = useState<Size | null>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => watchDismiss(node.current, () => close.current()), []);

  const position =
    size === null
      ? { left: 0, top: 0 }
      : anchor.kind === "point"
        ? placeAtPoint(anchor, size, bounds)
        : placeAtAnchor(anchor, size, bounds);

  return (
    <>
      {Platform.OS === "web" ? null : (
        <Pressable
          accessibilityLabel="Close menu"
          onPress={onClose}
          style={{ position: "absolute", left: 0, top: 0, right: 0, bottom: 0 }}
        />
      )}
      <View
        ref={node}
        accessibilityRole="menu"
        accessibilityLabel={label}
        onLayout={(event) => {
          const { width: measuredWidth, height } = event.nativeEvent.layout;
          if (!size || size.width !== measuredWidth || size.height !== height)
            setSize({ width: measuredWidth, height });
        }}
        style={{
          position: "absolute",
          left: position.left,
          top: position.top,
          opacity: size === null ? 0 : 1,
          zIndex: 50,
          width,
          minWidth: 196,
          maxWidth: Math.max(196, bounds.width - 16),
          padding: 4,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface1,
          shadowColor: "#000",
          shadowOpacity: 0.4,
          shadowRadius: 12,
          shadowOffset: { width: 0, height: 12 },
          elevation: 8,
        }}
      >
        {children}
      </View>
    </>
  );
}

function Header({ title, theme }: { title: string; theme: PluginTheme }) {
  return (
    <Text
      numberOfLines={1}
      selectable={false}
      style={{
        paddingHorizontal: 8,
        paddingTop: 5,
        paddingBottom: 4,
        color: theme.colors.foregroundMuted,
        fontSize: 11,
      }}
    >
      {title}
    </Text>
  );
}

function Item({
  icon,
  label,
  hint,
  danger,
  disabled,
  checked,
  trailing,
  indent = 0,
  compact,
  theme,
  register,
  onPress,
}: {
  /** Null keeps the icon's space empty, for unchecked choices. */
  icon: string | null;
  label: string;
  hint?: string;
  danger?: boolean;
  disabled?: boolean;
  /** Radio choices: whether this one is selected. */
  checked?: boolean;
  trailing?: ReactNode;
  indent?: number;
  compact: boolean;
  theme: PluginTheme;
  register?(node: View | null): void;
  onPress(): void;
}) {
  const color = danger ? theme.colors.statusDanger : theme.colors.foreground;
  return (
    <Pressable
      ref={register}
      accessibilityRole="menuitem"
      accessibilityLabel={hint ? `${label}. ${hint}` : label}
      accessibilityState={{ disabled: !!disabled, ...(checked === undefined ? {} : { checked }) }}
      disabled={disabled}
      onPress={onPress}
      style={(state) => ({
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        minHeight: compact ? 40 : 28,
        paddingVertical: 4,
        paddingRight: 8,
        paddingLeft: 8 + indent * 14,
        borderRadius: 5,
        backgroundColor:
          !disabled && ((state as { hovered?: boolean; focused?: boolean }).hovered ||
          (state as { focused?: boolean }).focused ||
          state.pressed)
            ? theme.colors.surface2
            : undefined,
        ...noOutline,
      })}
    >
      {icon === null ? (
        <View style={{ width: 14, height: 14 }} />
      ) : (
        <Icon
          name={icon}
          size={14}
          color={
            danger
              ? theme.colors.statusDanger
              : checked
                ? theme.colors.foreground
                : theme.colors.foregroundMuted
          }
        />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          numberOfLines={1}
          selectable={false}
          style={{
            color: disabled ? theme.colors.foregroundMuted : color,
            fontSize: compact ? 14 : 12,
            lineHeight: compact ? 20 : 16,
          }}
        >
          {label}
        </Text>
        {hint ? (
          <Text
            selectable={false}
            style={{ color: theme.colors.foregroundMuted, fontSize: 11, lineHeight: 14 }}
          >
            {hint}
          </Text>
        ) : null}
      </View>
      {trailing}
    </Pressable>
  );
}

/** Arrow keys, Home and End move between items; Tab closes. Enter presses the focused item. */
function useItemFocus(autoFocus: boolean, onClose: () => void) {
  const items = useRef<(View | null)[]>([]);
  const index = useRef(-1);
  useEffect(() => {
    if (!autoFocus) return;
    const timer = setTimeout(() => {
      const first = items.current.findIndex((item) => item !== null);
      if (first >= 0) {
        index.current = first;
        focusNode(items.current[first]);
      }
    }, 0);
    return () => clearTimeout(timer);
  }, [autoFocus]);
  const register = (position: number) => (node: View | null) => {
    items.current[position] = node;
  };
  const keyProps = keyDownProps((event) => {
    const live = items.current
      .map((item, position) => ({ item, position }))
      .filter((entry) => entry.item !== null);
    if (live.length === 0) return;
    const at = live.findIndex((entry) => entry.position === index.current);
    let next: number | null = null;
    if (event.key === "ArrowDown") next = at < 0 ? 0 : (at + 1) % live.length;
    else if (event.key === "ArrowUp") next = at <= 0 ? live.length - 1 : at - 1;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = live.length - 1;
    else if (event.key === "Tab") {
      event.preventDefault();
      onClose();
      return;
    }
    if (next === null) return;
    event.preventDefault();
    const target = live[next];
    if (!target) return;
    index.current = target.position;
    focusNode(target.item);
  });
  return { register, keyProps };
}

export function MenuList({
  title,
  entries,
  theme,
  compact,
  autoFocus,
  onSelect,
  onClose,
}: {
  title: string | null;
  entries: MenuEntry[];
  theme: PluginTheme;
  compact: boolean;
  autoFocus: boolean;
  onSelect(action: MenuAction): void;
  onClose(): void;
}) {
  const { register, keyProps } = useItemFocus(autoFocus, onClose);
  return (
    <View {...keyProps}>
      {title ? <Header title={title} theme={theme} /> : null}
      {entries.map((entry, position) =>
        entry.type === "separator" ? (
          <View
            key={`separator-${position}`}
            style={{ height: 1, marginVertical: 4, marginHorizontal: 2, backgroundColor: theme.colors.border }}
          />
        ) : (
          <Item
            key={entry.id}
            icon={entry.icon}
            label={entry.label}
            hint={entry.hint}
            danger={entry.danger}
            compact={compact}
            theme={theme}
            register={register(position)}
            onPress={() => onSelect(entry.id)}
          />
        ),
      )}
    </View>
  );
}

/** The view switcher and Display menu: headed groups of radio choices. */
export function ChoiceList({
  title,
  entries,
  theme,
  compact,
  autoFocus,
  onSelect,
  onClose,
}: {
  title: string | null;
  entries: ChoiceEntry[];
  theme: PluginTheme;
  compact: boolean;
  autoFocus: boolean;
  onSelect(entry: Extract<ChoiceEntry, { type: "choice" }>): void;
  onClose(): void;
}) {
  const { register, keyProps } = useItemFocus(autoFocus, onClose);
  return (
    <View {...keyProps}>
      {title ? <Header title={title} theme={theme} /> : null}
      {entries.map((entry, position) =>
        entry.type === "separator" ? (
          <View
            key={`separator-${position}`}
            style={{ height: 1, marginVertical: 4, marginHorizontal: 2, backgroundColor: theme.colors.border }}
          />
        ) : entry.type === "header" ? (
          <Header key={`header-${position}`} title={entry.label} theme={theme} />
        ) : (
          <Item
            key={`${position}-${entry.label}`}
            icon={entry.icon}
            label={entry.label}
            hint={entry.hint}
            checked={entry.checked}
            compact={compact}
            theme={theme}
            register={register(position)}
            onPress={() => onSelect(entry)}
          />
        ),
      )}
    </View>
  );
}

export function FolderPickerList({
  title,
  options,
  footer,
  theme,
  compact,
  onSelect,
  onClose,
}: {
  title: string | null;
  options: FolderOption[];
  footer: string | null;
  theme: PluginTheme;
  compact: boolean;
  onSelect(folderId: string | null): void;
  onClose(): void;
}) {
  const { register, keyProps } = useItemFocus(!compact, onClose);
  const list = options.map((option, position) => (
    <Item
      key={option.id ?? "top"}
      icon={option.id === null ? "List" : "Folder"}
      label={option.name}
      indent={option.depth}
      disabled={option.current}
      compact={compact}
      theme={theme}
      register={option.current ? undefined : register(position)}
      onPress={() => onSelect(option.id)}
      trailing={
        option.current ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 3 }}>
            <Icon name="Check" size={12} color={theme.colors.foregroundMuted} />
            <Text selectable={false} style={{ color: theme.colors.foregroundMuted, fontSize: 11 }}>
              current
            </Text>
          </View>
        ) : null
      }
    />
  ));
  return (
    <View {...keyProps}>
      {title ? <Header title={title} theme={theme} /> : null}
      {compact ? list : <ScrollView style={{ maxHeight: 300 }}>{list}</ScrollView>}
      {footer ? (
        <Text
          style={{
            marginTop: 4,
            paddingHorizontal: 8,
            paddingTop: 6,
            paddingBottom: 4,
            borderTopWidth: 1,
            borderTopColor: theme.colors.border,
            color: theme.colors.foregroundMuted,
            fontSize: 11,
          }}
        >
          {footer}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * A workspace's labels: a press assigns or removes one and the list stays open; Enter in the field
 * assigns the typed label, creating it on the host when it's new.
 */
export function LabelPickerList({
  title,
  choices,
  theme,
  compact,
  autoFocus,
  onToggle,
  onCreate,
  onClose,
}: {
  title: string | null;
  choices: (LabelChoice & { pending: boolean })[];
  theme: PluginTheme;
  compact: boolean;
  /** Opened from the keyboard: focus the first label rather than the field. */
  autoFocus: boolean;
  onToggle(choice: LabelChoice): void;
  onCreate(name: string): void;
  onClose(): void;
}) {
  const [value, setValue] = useState("");
  const { register, keyProps } = useItemFocus(autoFocus, onClose);
  const list = choices.map((choice, position) => (
    <Item
      key={choice.name.toLowerCase()}
      icon={choice.assigned ? "Check" : null}
      label={choice.name}
      checked={choice.assigned}
      disabled={choice.pending}
      compact={compact}
      theme={theme}
      register={choice.pending ? undefined : register(position)}
      onPress={() => onToggle(choice)}
    />
  ));
  return (
    <View>
      {title ? <Header title={title} theme={theme} /> : null}
      <TextInput
        autoFocus={!autoFocus && !compact}
        value={value}
        placeholder="New label"
        placeholderTextColor={theme.colors.foregroundMuted}
        accessibilityLabel="New label"
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        returnKeyType="done"
        submitBehavior="submit"
        blurOnSubmit={false}
        onChangeText={setValue}
        onSubmitEditing={() => {
          if (value.trim() === "") return;
          onCreate(value);
          setValue("");
        }}
        style={{
          height: compact ? 36 : 26,
          marginHorizontal: 4,
          marginTop: 2,
          marginBottom: choices.length > 0 ? 4 : 2,
          paddingHorizontal: 6,
          paddingVertical: 0,
          borderWidth: 1,
          borderRadius: 4,
          borderColor: theme.colors.border,
          backgroundColor: theme.colors.surface0,
          color: theme.colors.foreground,
          fontSize: compact ? 14 : 12,
          ...noOutline,
        }}
      />
      {choices.length === 0 ? (
        <Text
          selectable={false}
          style={{ paddingHorizontal: 8, paddingVertical: 4, color: theme.colors.foregroundMuted, fontSize: 11 }}
        >
          No labels on this host yet. Type one and press Enter.
        </Text>
      ) : (
        <View {...keyProps}>
          {compact ? list : <ScrollView style={{ maxHeight: 300 }}>{list}</ScrollView>}
        </View>
      )}
    </View>
  );
}

/** Touch layouts: the same content in Paseo's modal sheet. */
export function Sheet({
  title,
  onClose,
  children,
}: {
  title: string;
  onClose(): void;
  children: ReactNode;
}) {
  return (
    <Modal
      title={title}
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 8, gap: 0 }}>{children}</Modal.Content>
    </Modal>
  );
}
