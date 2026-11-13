import type { PluginTheme } from "@getpaseo/plugin";
import { Modal } from "@getpaseo/plugin/client/ui";
import { type Ref, useEffect, useRef } from "react";
import { Platform, Pressable, ScrollView, Text, View } from "react-native";
import type { Confirmation } from "../shared/confirm";
import { focusNode } from "./web";

/**
 * A destructive-action confirmation in Paseo's modal: a dialog on desktop, a sheet on touch.
 * Focus starts on Cancel, so Enter cancels; Escape and an outside press cancel too.
 */
export function ConfirmDialog({
  confirmation,
  theme,
  touch,
  onConfirm,
  onCancel,
}: {
  confirmation: Confirmation;
  theme: PluginTheme;
  touch: boolean;
  onConfirm(): void;
  onCancel(): void;
}) {
  const cancelButton = useRef<View | null>(null);
  const settled = useRef(false);
  const finish = (confirmed: boolean) => {
    if (settled.current) return;
    settled.current = true;
    if (confirmed) onConfirm();
    else onCancel();
  };

  useEffect(() => {
    if (touch) return;
    const timer = setTimeout(() => focusNode(cancelButton.current), 0);
    return () => clearTimeout(timer);
  }, [touch]);

  return (
    <Modal
      title={confirmation.title}
      open
      onOpenChange={(open) => {
        if (!open) finish(false);
      }}
    >
      <Modal.Content contentContainerStyle={{ padding: 16, gap: 16 }}>
        <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>
          {confirmation.message}
        </Text>
        {confirmation.list && confirmation.list.length > 0 ? (
          <ScrollView
            accessibilityRole="list"
            style={{ maxHeight: 120 }}
            contentContainerStyle={{ gap: 2 }}
          >
            {confirmation.list.map((name, index) => (
              <Text
                key={`${index}:${name}`}
                numberOfLines={1}
                style={{ color: theme.colors.foregroundMuted, fontSize: 12, lineHeight: 17 }}
              >
                {name}
              </Text>
            ))}
          </ScrollView>
        ) : null}
        {confirmation.note ? (
          <Text style={{ color: theme.colors.foreground, fontSize: 13, lineHeight: 18 }}>
            {confirmation.note}
          </Text>
        ) : null}
        <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }}>
          <DialogButton
            ref={cancelButton}
            label="Cancel"
            theme={theme}
            touch={touch}
            onPress={() => finish(false)}
          />
          <DialogButton
            label={confirmation.confirmLabel}
            danger
            theme={theme}
            touch={touch}
            onPress={() => finish(true)}
          />
        </View>
      </Modal.Content>
    </Modal>
  );
}

function DialogButton({
  ref,
  label,
  danger,
  theme,
  touch,
  onPress,
}: {
  ref?: Ref<View>;
  label: string;
  danger?: boolean;
  theme: PluginTheme;
  touch: boolean;
  onPress(): void;
}) {
  const color = danger ? theme.colors.statusDanger : theme.colors.foreground;
  return (
    <Pressable
      ref={ref}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={(state) => {
        const { hovered, focused } = state as { hovered?: boolean; focused?: boolean };
        return {
          flex: touch ? 1 : undefined,
          alignItems: "center",
          justifyContent: "center",
          minHeight: touch ? 44 : 30,
          paddingHorizontal: 14,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: focused ? theme.colors.accent : danger ? color : theme.colors.border,
          backgroundColor: hovered || state.pressed ? theme.colors.surface2 : undefined,
          ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
        };
      }}
    >
      <Text
        selectable={false}
        style={{ color, fontSize: touch ? 15 : 13, fontWeight: danger ? "500" : "400" }}
      >
        {label}
      </Text>
    </Pressable>
  );
}
