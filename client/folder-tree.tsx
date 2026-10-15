import type { PluginTheme } from "@getpaseo/plugin";
import { Icon, Modal, ScrollView } from "@getpaseo/plugin/client/react-native";
import { useMemo, useState } from "react";
import { Pressable, Text, View } from "react-native";
import { EMPTY_LAYOUT } from "../shared/layout";
import { type TreeRow, type WorkspaceStatus, buildTree, flattenTree } from "../shared/tree";
import { type ActionTarget, ActionSheet } from "./action-sheet";
import { useDirectory } from "./use-directory";
import { useLayout } from "./use-layout";

export interface FolderTreeProps {
  theme: PluginTheme;
  compact: boolean;
  onOpenWorkspace?: (workspaceId: string) => void;
}

const INDENT = 16;

function statusColor(theme: PluginTheme, status: WorkspaceStatus): string {
  switch (status) {
    case "running":
      return theme.colors.accent;
    case "needs_input":
    case "attention":
      return theme.colors.statusWarning;
    case "failed":
      return theme.colors.statusDanger;
    case "done":
      return theme.colors.foregroundMuted;
  }
}

export function FolderTree({ theme, compact, onOpenWorkspace }: FolderTreeProps) {
  const directory = useDirectory();
  const liveProjectIds = useMemo(
    () => new Set(directory.status === "ready" ? directory.projects.map((project) => project.id) : []),
    [directory],
  );
  const { settings, run } = useLayout(liveProjectIds);
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [target, setTarget] = useState<ActionTarget | null>(null);
  const [confirmReset, setConfirmReset] = useState(false);

  const layout = settings.status === "ready" ? settings.values : EMPTY_LAYOUT;
  const rows = useMemo(
    () =>
      directory.status === "ready"
        ? flattenTree(buildTree(layout, directory.projects, directory.workspaces), expanded)
        : [],
    [directory, layout, expanded],
  );
  const editable = settings.status === "ready" && directory.status === "ready";

  const styles = useMemo(
    () => ({
      root: { flex: 1, backgroundColor: theme.colors.surface0 },
      toolbar: {
        flexDirection: "row" as const,
        justifyContent: "flex-end" as const,
        paddingHorizontal: compact ? 12 : 16,
        paddingVertical: 8,
        borderBottomWidth: 1,
        borderBottomColor: theme.colors.border,
      },
      toolbarButton: { flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
      row: {
        flexDirection: "row" as const,
        alignItems: "center" as const,
        gap: 6,
        paddingVertical: compact ? 10 : 6,
        paddingRight: compact ? 12 : 16,
      },
      rowPress: { flex: 1, flexDirection: "row" as const, alignItems: "center" as const, gap: 6 },
      name: { color: theme.colors.foreground, fontSize: 14, flexShrink: 1 },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      dot: { width: 8, height: 8, borderRadius: 4 },
      banner: {
        margin: compact ? 12 : 16,
        padding: 12,
        gap: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.surface1,
      },
      bannerText: { color: theme.colors.foreground, fontSize: 13 },
      link: { color: theme.colors.accent, fontSize: 13 },
    }),
    [theme, compact],
  );

  const toggle = (key: string) =>
    setExpanded((previous) => {
      const next = new Set(previous);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  function banner(text: string, actionLabel: string, onPress: () => void) {
    return (
      <View style={styles.banner}>
        <Text style={styles.bannerText}>{text}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel={actionLabel} onPress={onPress}>
          <Text style={styles.link}>{actionLabel}</Text>
        </Pressable>
      </View>
    );
  }

  function renderRow(row: TreeRow) {
    const indent = { paddingLeft: (compact ? 12 : 16) + row.depth * INDENT };
    if (row.kind === "workspace") {
      return (
        <Pressable
          key={row.key}
          accessibilityRole="button"
          accessibilityLabel={`Open workspace ${row.name}`}
          disabled={!onOpenWorkspace}
          onPress={() => onOpenWorkspace?.(row.id)}
          style={[styles.row, indent]}
        >
          <View style={[styles.dot, { backgroundColor: statusColor(theme, row.status) }]} />
          <Text style={styles.name} numberOfLines={1}>
            {row.name}
          </Text>
        </Pressable>
      );
    }
    const isFolder = row.kind === "folder";
    return (
      <View key={row.key} style={[styles.row, indent]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${row.expanded ? "Collapse" : "Expand"} ${row.name}`}
          onPress={() => toggle(row.key)}
          style={styles.rowPress}
        >
          <Icon
            name={row.expanded ? "ChevronDown" : "ChevronRight"}
            size={14}
            color={theme.colors.foregroundMuted}
          />
          <Icon name={isFolder ? "Folder" : "FolderGit2"} size={14} color={theme.colors.foregroundMuted} />
          <Text style={styles.name} numberOfLines={1}>
            {row.name}
          </Text>
          {row.kind === "project" && row.workspaceCount > 0 ? (
            <Text style={styles.muted}>{row.workspaceCount}</Text>
          ) : null}
        </Pressable>
        {editable ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Actions for ${row.name}`}
            onPress={() => setTarget({ kind: row.kind, id: row.id, name: row.name })}
          >
            <Icon name="Ellipsis" size={16} color={theme.colors.foregroundMuted} />
          </Pressable>
        ) : null}
      </View>
    );
  }

  return (
    <View style={styles.root}>
      <View style={styles.toolbar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="New folder"
          disabled={!editable}
          onPress={() => setTarget({ kind: "new-folder", parentId: null })}
          style={styles.toolbarButton}
        >
          <Icon name="FolderPlus" size={16} color={theme.colors.foreground} />
          <Text style={styles.name}>New folder</Text>
        </Pressable>
      </View>
      {settings.status === "error"
        ? banner(`Couldn't load folders: ${settings.error}`, "Retry", () => void settings.reload())
        : null}
      {settings.status === "invalid"
        ? banner(
            `Saved folders failed validation: ${settings.error}`,
            "Reset folders…",
            () => setConfirmReset(true),
          )
        : null}
      {directory.status === "error"
        ? banner(`Couldn't load projects: ${directory.error}`, "Retry", directory.retry)
        : null}
      {directory.status === "loading" ? (
        <Text style={[styles.muted, { padding: 16 }]}>Loading projects…</Text>
      ) : null}
      <ScrollView>{rows.map(renderRow)}</ScrollView>
      {target ? (
        <ActionSheet
          target={target}
          layout={layout}
          theme={theme}
          onClose={() => setTarget(null)}
          run={run}
        />
      ) : null}
      <Modal title="Reset folders?" open={confirmReset} onOpenChange={setConfirmReset}>
        <Modal.Content>
          <Text style={styles.bannerText}>
            This deletes every folder. Projects go back to the top level.
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Reset folders"
            onPress={() => {
              setConfirmReset(false);
              void settings.reset();
            }}
          >
            <Text style={[styles.link, { color: theme.colors.statusDanger }]}>Reset folders</Text>
          </Pressable>
        </Modal.Content>
      </Modal>
    </View>
  );
}
