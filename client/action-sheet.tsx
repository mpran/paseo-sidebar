import type { PluginTheme } from "@getpaseo/plugin";
import { Modal, TextInput } from "@getpaseo/plugin/client/react-native";
import { type ReactElement, useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import type { Layout } from "../shared/layout";
import { type LayoutOp, newFolderId } from "../shared/ops";
import { folderOptions } from "../shared/tree";

export type ActionTarget =
  | { kind: "folder"; id: string; name: string }
  | { kind: "project"; id: string; name: string }
  | { kind: "new-folder"; parentId: string | null };

type Step =
  | { kind: "menu" }
  | { kind: "name"; mode: "create"; parentId: string | null }
  | { kind: "name"; mode: "rename" }
  | { kind: "move" };

export interface ActionSheetProps {
  target: ActionTarget;
  layout: Layout;
  theme: PluginTheme;
  onClose(): void;
  run(op: LayoutOp): Promise<boolean>;
}

function initialStep(target: ActionTarget): Step {
  return target.kind === "new-folder"
    ? { kind: "name", mode: "create", parentId: target.parentId }
    : { kind: "menu" };
}

export function ActionSheet({ target, layout, theme, onClose, run }: ActionSheetProps) {
  const [step, setStep] = useState<Step>(() => initialStep(target));
  const [name, setName] = useState(target.kind === "folder" ? target.name : "");
  const [busy, setBusy] = useState(false);
  const styles = useMemo(
    () => ({
      row: { paddingVertical: 12, paddingHorizontal: 4 },
      text: { color: theme.colors.foreground, fontSize: 15 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      danger: { color: theme.colors.statusDanger, fontSize: 15 },
      input: {
        color: theme.colors.foreground,
        borderColor: theme.colors.border,
        borderWidth: 1,
        borderRadius: 8,
        paddingHorizontal: 12,
        paddingVertical: 10,
      },
      button: {
        marginTop: 12,
        paddingVertical: 10,
        borderRadius: 8,
        alignItems: "center" as const,
        backgroundColor: theme.colors.accent,
      },
      buttonText: { color: theme.colors.accentForeground, fontSize: 15 },
    }),
    [theme],
  );

  async function submit(op: LayoutOp) {
    if (busy) return;
    setBusy(true);
    const saved = await run(op);
    setBusy(false);
    if (saved) onClose();
  }

  const title = target.kind === "new-folder" ? "New folder" : target.name;

  function action(label: string, onPress: () => void, danger = false) {
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityLabel={label}
        style={styles.row}
        disabled={busy}
        onPress={onPress}
      >
        <Text style={danger ? styles.danger : styles.text}>{label}</Text>
      </Pressable>
    );
  }

  let body: ReactElement;
  if (step.kind === "menu" && target.kind === "folder") {
    body = (
      <View>
        {action("New subfolder", () => {
          setName("");
          setStep({ kind: "name", mode: "create", parentId: target.id });
        })}
        {action("Rename", () => setStep({ kind: "name", mode: "rename" }))}
        {action("Move to…", () => setStep({ kind: "move" }))}
        {action("Delete", () => void submit({ type: "deleteFolder", folderId: target.id }), true)}
        <Text style={styles.muted}>Deleting moves its folders and projects up one level.</Text>
      </View>
    );
  } else if (step.kind === "menu") {
    body = <View>{action("Move to…", () => setStep({ kind: "move" }))}</View>;
  } else if (step.kind === "name") {
    const save = () => {
      if (step.mode === "create")
        void submit({ type: "createFolder", id: newFolderId(), name, parentId: step.parentId });
      else if (target.kind === "folder")
        void submit({ type: "renameFolder", folderId: target.id, name });
    };
    body = (
      <View>
        <TextInput
          accessibilityLabel="Folder name"
          autoFocus
          value={name}
          onChangeText={setName}
          onSubmitEditing={save}
          placeholder="Folder name"
          style={styles.input}
        />
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Save folder name"
          style={styles.button}
          disabled={busy}
          onPress={save}
        >
          <Text style={styles.buttonText}>{busy ? "Saving…" : "Save"}</Text>
        </Pressable>
      </View>
    );
  } else {
    const options = folderOptions(layout, target.kind === "folder" ? target.id : undefined);
    body = (
      <View>
        {options.map((option) => (
          <Pressable
            key={option.id ?? "top-level"}
            accessibilityRole="button"
            accessibilityLabel={`Move to ${option.name}`}
            style={[styles.row, { paddingLeft: 4 + option.depth * 16 }]}
            disabled={busy}
            onPress={() => {
              if (target.kind === "folder")
                void submit({ type: "moveFolder", folderId: target.id, parentId: option.id });
              else if (target.kind === "project")
                void submit({ type: "placeProject", projectId: target.id, folderId: option.id });
            }}
          >
            <Text style={styles.text}>{option.name}</Text>
          </Pressable>
        ))}
      </View>
    );
  }

  return (
    <Modal title={title} open onOpenChange={(open) => (open ? undefined : onClose())}>
      <Modal.Content>{body}</Modal.Content>
    </Modal>
  );
}
