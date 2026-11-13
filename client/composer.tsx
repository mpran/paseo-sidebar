import type { PluginTheme } from "@getpaseo/plugin";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useState } from "react";
import { Platform, Text, View } from "react-native";
import { ActionButton } from "./queues";
import { blockContextMenuProps } from "./web";

const LINE = 16;

interface KeyEvent {
  nativeEvent: { key: string; metaKey?: boolean; ctrlKey?: boolean };
  preventDefault(): void;
}

/**
 * The editable prompt a queue action opens. Nothing is sent until the user presses Send or
 * Cmd/Ctrl+Enter; Enter inserts a newline, Esc cancels. A failed send keeps the text and shows
 * the error. Inline below the row on desktop, inside a sheet on touch (the caller wraps it).
 */
export function Composer({
  title,
  initial,
  running,
  theme,
  touch,
  onSend,
  onCancel,
}: {
  /** "To “agent” in workspace". */
  title: string;
  initial: string;
  /** The agent is mid-turn: the message joins it. */
  running: boolean;
  theme: PluginTheme;
  touch: boolean;
  /** Rejects with the send error. */
  onSend(text: string): Promise<void>;
  onCancel(): void;
}) {
  const [value, setValue] = useState(initial);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The cursor starts at the end; after that the field owns its selection.
  const [selection, setSelection] = useState<{ start: number; end: number } | undefined>({
    start: initial.length,
    end: initial.length,
  });
  const muted = theme.colors.foregroundMuted;
  const empty = value.trim() === "";

  const send = () => {
    if (empty || sending) return;
    setSending(true);
    setError(null);
    onSend(value).then(
      () => setSending(false),
      (failure: unknown) => {
        setSending(false);
        setError(failure instanceof Error ? failure.message : String(failure));
      },
    );
  };

  const onKeyPress = (event: KeyEvent) => {
    const { key, metaKey, ctrlKey } = event.nativeEvent;
    if (key === "Escape") {
      event.preventDefault();
      onCancel();
    } else if (key === "Enter" && (metaKey || ctrlKey)) {
      event.preventDefault();
      send();
    }
  };

  return (
    <View
      accessibilityLabel={title}
      style={{
        gap: 6,
        marginTop: touch ? 0 : 2,
        marginBottom: touch ? 0 : 4,
        marginLeft: touch ? 0 : 34,
        marginRight: touch ? 0 : 8,
        padding: touch ? 0 : 8,
        borderRadius: 6,
        borderWidth: touch ? 0 : 1,
        borderColor: theme.colors.border,
        backgroundColor: touch ? undefined : theme.colors.surface1,
      }}
    >
      {touch ? null : (
        <Text numberOfLines={1} selectable={false} style={{ color: muted, fontSize: 11 }}>
          {title}
        </Text>
      )}
      <View {...blockContextMenuProps()}>
        <TextInput
          value={value}
          onChangeText={(text) => {
            setValue(text);
            setError(null);
          }}
          selection={selection}
          onSelectionChange={() => setSelection(undefined)}
          multiline
          autoFocus
          editable={!sending}
          accessibilityLabel="Message"
          onKeyPress={onKeyPress}
          style={{
            minHeight: 3 * LINE + 12,
            maxHeight: 8 * LINE + 12,
            paddingVertical: 6,
            paddingHorizontal: 8,
            borderRadius: 5,
            borderWidth: 1,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface0,
            color: theme.colors.foreground,
            fontSize: touch ? 15 : 12,
            lineHeight: touch ? 20 : LINE,
            textAlignVertical: "top",
            ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
          }}
        />
      </View>
      {running ? (
        <Text style={{ color: muted, fontSize: 11, lineHeight: 14 }}>
          The agent is working. Your message joins its current turn.
        </Text>
      ) : null}
      {error ? (
        <Text role="alert" style={{ color: theme.colors.statusDanger, fontSize: 11, lineHeight: 14 }}>
          Couldn’t send: {error}
        </Text>
      ) : null}
      <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 6 }}>
        <ActionButton
          label="Cancel"
          icon={null}
          kind="ghost"
          theme={theme}
          touch={touch}
          onPress={onCancel}
        />
        <ActionButton
          label="Send"
          icon="Send"
          kind="primary"
          theme={theme}
          touch={touch}
          busy={sending}
          disabled={empty}
          onPress={send}
        />
      </View>
    </View>
  );
}
