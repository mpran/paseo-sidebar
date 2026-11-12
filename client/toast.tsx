import type { PluginTheme } from "@getpaseo/plugin";
import { Icon } from "@getpaseo/plugin/client/ui";
import { useCallback, useEffect, useRef, useState } from "react";
import { Pressable, Text, View } from "react-native";

export interface ToastInput {
  message: string;
  undo?: () => void;
  error?: boolean;
}

const UNDO_MS = 6000;
const PLAIN_MS = 2500;
const ERROR_MS = 4000;

/** Paseo's toast has no action button, so Undo needs a toast of our own inside the view. */
export function useViewToast() {
  const [toast, setToast] = useState<(ToastInput & { id: number }) | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const next = useRef(0);
  const undoOpen = useRef(false);

  const hide = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    undoOpen.current = false;
    setToast(null);
  }, []);
  /** Hides the toast only if it offers Undo. */
  const dismissUndo = useCallback(() => {
    if (undoOpen.current) hide();
  }, [hide]);
  const show = useCallback(
    (input: ToastInput) => {
      if (timer.current) clearTimeout(timer.current);
      next.current += 1;
      undoOpen.current = input.undo !== undefined;
      setToast({ ...input, id: next.current });
      timer.current = setTimeout(hide, input.undo ? UNDO_MS : input.error ? ERROR_MS : PLAIN_MS);
    },
    [hide],
  );
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  return { toast, show, hide, dismissUndo };
}

export function Toast({
  toast,
  theme,
  onHide,
}: {
  toast: ToastInput;
  theme: PluginTheme;
  onHide(): void;
}) {
  const { undo } = toast;
  return (
    <View
      accessibilityRole="alert"
      accessibilityLiveRegion="polite"
      style={{
        position: "absolute",
        left: 8,
        right: 8,
        bottom: 8,
        zIndex: 40,
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
        paddingVertical: 8,
        paddingLeft: 10,
        paddingRight: 6,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: toast.error ? theme.colors.statusDanger : theme.colors.border,
        backgroundColor: theme.colors.surface2,
        shadowColor: "#000",
        shadowOpacity: 0.2,
        shadowRadius: 8,
        shadowOffset: { width: 0, height: 4 },
        elevation: 4,
      }}
    >
      <Text style={{ flex: 1, minWidth: 0, color: theme.colors.foreground, fontSize: 12, lineHeight: 16 }}>
        {toast.message}
      </Text>
      {undo ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Undo"
          onPress={() => {
            onHide();
            undo();
          }}
          style={(state) => ({
            paddingHorizontal: 6,
            paddingVertical: 2,
            borderRadius: 5,
            backgroundColor:
              (state as { hovered?: boolean }).hovered || state.pressed
                ? theme.colors.surface1
                : undefined,
          })}
        >
          <Text style={{ color: theme.colors.foreground, fontSize: 12, fontWeight: "600" }}>
            Undo
          </Text>
        </Pressable>
      ) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Dismiss"
        onPress={onHide}
        hitSlop={6}
        style={{ padding: 2, borderRadius: 5 }}
      >
        <Icon name="X" size={14} color={theme.colors.foregroundMuted} />
      </Pressable>
    </View>
  );
}
