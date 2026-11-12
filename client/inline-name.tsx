import type { PluginTheme } from "@getpaseo/plugin";
import { TextInput } from "@getpaseo/plugin/client/ui";
import { useRef, useState } from "react";
import { Platform, Text, View } from "react-native";
import { FOLDER_NAME_MAX, validateName } from "../shared/layout";
import { blockContextMenuProps, windowHasFocus } from "./web";

/**
 * In-place name editor: Enter saves, Escape cancels, blur saves. A blank or over-long name shows
 * a red hint and does not save; on blur it cancels instead, since the field is gone.
 */
export function InlineName({
  initial,
  placeholder,
  theme,
  onSave,
  onCancel,
}: {
  initial: string;
  placeholder: string;
  theme: PluginTheme;
  /** `fromBlur` is true when focus left the field, so the caller shouldn't take it back. */
  onSave(name: string, fromBlur: boolean): void;
  onCancel(fromBlur: boolean): void;
}) {
  const [value, setValue] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const done = useRef(false);

  const finish = (fromBlur: boolean) => {
    if (done.current) return;
    const name = value.trim();
    if (initial !== "" && name === initial.trim()) {
      done.current = true;
      onCancel(fromBlur);
      return;
    }
    const problem = validateName(name);
    if (problem) {
      if (fromBlur) {
        done.current = true;
        onCancel(true);
      } else setError(problem);
      return;
    }
    done.current = true;
    onSave(name, fromBlur);
  };
  const cancel = () => {
    if (done.current) return;
    done.current = true;
    onCancel(false);
  };

  return (
    <View {...blockContextMenuProps()} style={{ flex: 1, minWidth: 0 }}>
      <TextInput
        autoFocus
        selectTextOnFocus
        value={value}
        placeholder={placeholder}
        placeholderTextColor={theme.colors.foregroundMuted}
        accessibilityLabel={placeholder}
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        returnKeyType="done"
        submitBehavior="submit"
        blurOnSubmit={false}
        onChangeText={(text) => {
          setValue(text);
          const length = text.trim().length;
          setError(length > FOLDER_NAME_MAX ? validateName(text) : null);
        }}
        onSubmitEditing={() => finish(false)}
        onBlur={() => {
          // Switching apps blurs the field too; keep editing until focus really moves.
          if (windowHasFocus()) finish(true);
        }}
        onKeyPress={(event) => {
          if (event.nativeEvent.key === "Escape") cancel();
        }}
        style={{
          height: Platform.OS === "web" ? 20 : 28,
          marginVertical: -2,
          paddingHorizontal: 5,
          paddingVertical: 0,
          borderWidth: 1,
          borderRadius: 4,
          borderColor: error ? theme.colors.statusDanger : theme.colors.accent,
          backgroundColor: theme.colors.surface0,
          color: theme.colors.foreground,
          fontSize: 12,
          ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
        }}
      />
      {error ? (
        <Text
          accessibilityLiveRegion="polite"
          style={{ marginTop: 4, color: theme.colors.statusDanger, fontSize: 11, lineHeight: 14 }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
