import type { PluginSidebarViewProps } from "@getpaseo/plugin/client";
import { usePaseo } from "@getpaseo/plugin/client";
import { Icon, Loading, ScrollView, TextInput, copyText } from "@getpaseo/plugin/client/ui";
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type TextInput as NativeTextInput,
  Platform,
  Pressable,
  Text,
  View,
} from "react-native";
import { type Confirmation, archiveConfirmation, deleteFolderConfirmation } from "../shared/confirm";
import { type DragSubject, dropVerdict } from "../shared/drop";
import type { Size } from "../shared/geometry";
import { type NavKey, focusFromKeyboard, navigate } from "../shared/keyboard";
import { EMPTY_LAYOUT, type Layout } from "../shared/layout";
import { type MenuAction, menuFor, touchMenus } from "../shared/menu-items";
import { type LayoutOp, newFolderId } from "../shared/ops";
import { searchTerms, searchTree, withOverrides } from "../shared/search";
import {
  TOP_LEVEL,
  type TreeRow,
  buildTree,
  directContents,
  flattenTree,
  folderOptions,
  parentFolderName,
  rowKey,
  staleOpen,
} from "../shared/tree";
import { ConfirmDialog } from "./confirm";
import { InlineName } from "./inline-name";
import { type Anchor, FolderPickerList, MenuList, Popover, Sheet } from "./menu";
import { EmptyRow, INDENT, Row, RowContext, type RowEnvironment, rowName } from "./rows";
import { Toast, useViewToast } from "./toast";
import { useAgentTitles, useEntities } from "./use-entities";
import { useLayout } from "./use-layout";
import { useViewState } from "./use-view-state";
import {
  type ContextMenuPoint,
  type DropVerdict,
  type KeyInput,
  attachDropTarget,
  focusNode,
  isWeb,
  keyDownProps,
  watchDragEnd,
  watchFindShortcut,
  watchPointerDown,
} from "./web";

type NodeRow = Exclude<TreeRow, { kind: "empty" }>;

type MoveSubject =
  | { kind: "folder"; id: string; name: string }
  | { kind: "project"; key: string; name: string; folderId: string | null };

type Edit =
  | { kind: "folder"; key: string; folderId: string; initial: string }
  | { kind: "workspace"; key: string; workspaceKey: string; initial: string }
  | { kind: "new"; parentId: string | null };

interface PendingConfirm {
  confirmation: Confirmation;
  /** The row the menu was for; keyboard users get focus back on it after Cancel. */
  key: string;
  keyboard: boolean;
  /** Where keyboard focus goes after confirming, when the row itself goes away. */
  focusAfter: string | null;
  run(): void;
}

const NAV_KEYS = new Set<string>(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Home", "End"]);
const SHEET_CLOSE_MS = 350;
const TOOLBAR = "toolbar";
const END = "end";
const NO_OVERRIDES: ReadonlyMap<string, boolean> = new Map();

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function quoted(name: string): string {
  return `“${name}”`;
}

export function FoldersView({ theme, layout: host, active, navigation }: PluginSidebarViewProps) {
  const compact = host.compact;
  const touch = touchMenus(compact, Platform.OS);
  const paseo = usePaseo();
  const entities = useEntities();
  const { settings, run } = useLayout(entities.liveProjectKeys);
  const editable = settings.status === "ready";
  // useSettings parses a new `values` object on every render; the revision tracks its content.
  const revision = settings.status === "ready" ? settings.revision : null;
  const layout = useMemo<Layout>(
    () => (settings.status === "ready" ? settings.values : EMPTY_LAYOUT),
    [settings.status, revision],
  );
  const { expanded, setExpanded, expand, ready: viewReady } = useViewState(layout);
  const tree = useMemo(
    () => buildTree(layout, entities.projects, entities.workspaces, entities.agents),
    [layout, entities.projects, entities.workspaces, entities.agents],
  );
  const treeRef = useRef(tree);
  treeRef.current = tree;

  // ---------------------------------------------------------------- search

  const [query, setQuery] = useState("");
  // The terms decide the result, so a typed space doesn't re-render every row.
  const termsKey = searchTerms(query).join("\n");
  const terms = useMemo(() => (termsKey === "" ? [] : termsKey.split("\n")), [termsKey]);
  const searching = terms.length > 0;
  const agentTitles = useAgentTitles(searching);
  const search = useMemo(() => searchTree(tree, terms, agentTitles), [tree, terms, agentTitles]);
  // Rows toggled while searching. They belong to one query and never reach the saved state.
  const [overrides, setOverrides] = useState<{
    terms: string;
    open: ReadonlyMap<string, boolean>;
  }>({ terms: "", open: NO_OVERRIDES });
  const searchOpen = overrides.terms === termsKey ? overrides.open : NO_OVERRIDES;
  // Forget them once the query changes, so retyping it later starts from the search expansion.
  useEffect(
    () =>
      setOverrides((previous) =>
        previous.terms === termsKey || previous.open.size === 0
          ? previous
          : { terms: termsKey, open: NO_OVERRIDES },
      ),
    [termsKey],
  );
  const visibleExpanded = useMemo(
    () => (search.expanded ? withOverrides(search.expanded, searchOpen) : expanded),
    [search.expanded, searchOpen, expanded],
  );
  const termsRef = useRef(termsKey);
  termsRef.current = termsKey;
  const override = useCallback((keys: readonly string[], open: boolean) => {
    const current = termsRef.current;
    setOverrides((previous) => {
      const next = new Map(previous.terms === current ? previous.open : NO_OVERRIDES);
      for (const key of keys) next.set(key, open);
      return { terms: current, open: next };
    });
  }, []);
  const setRowExpanded = useCallback(
    (key: string, open: boolean) => {
      if (termsRef.current === "") setExpanded(key, open);
      else override([key], open);
    },
    [setExpanded, override],
  );
  const expandRows = useCallback(
    (keys: readonly string[]) => {
      if (termsRef.current === "") expand(keys);
      else override(keys, true);
    },
    [expand, override],
  );

  const rows = useMemo(() => flattenTree(search.tree, visibleExpanded), [search.tree, visibleExpanded]);
  const nodeRows = useMemo(
    () => rows.filter((row): row is NodeRow => row.kind !== "empty"),
    [rows],
  );
  const rowByKey = useMemo(() => new Map(nodeRows.map((row) => [row.key, row])), [nodeRows]);
  const { toast, show, hide, dismissUndo } = useViewToast();

  const [menu, setMenu] = useState<{ key: string; anchor: Anchor | null; keyboard: boolean } | null>(
    null,
  );
  const [picker, setPicker] = useState<{ subject: MoveSubject; anchor: Anchor | null } | null>(
    null,
  );
  const [edit, setEdit] = useState<Edit | null>(null);
  const [focusedKey, setFocusedKey] = useState<string | null>(null);
  const [keyboardActive, setKeyboardActive] = useState(false);
  const keyboardRef = useRef(keyboardActive);
  keyboardRef.current = keyboardActive;
  const [drag, setDrag] = useState<{ subject: DragSubject; key: string } | null>(null);
  const [dropTarget, setDropTarget] = useState<{ target: string; verdict: DropVerdict } | null>(
    null,
  );
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [confirmReset, setConfirmReset] = useState(false);
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null);

  const root = useRef<View | null>(null);
  const toolbar = useRef<View | null>(null);
  const searchInput = useRef<NativeTextInput | null>(null);
  const endArea = useRef<View | null>(null);
  const nodes = useRef(new Map<string, View | null>());
  const dragRef = useRef<{ subject: DragSubject; key: string } | null>(null);
  const dismissed = useRef<{ key: string; at: number } | null>(null);
  const keyboardMenuAt = useRef(0);
  const pendingFocus = useRef<string | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const selectedKey = active.workspace ? rowKey("workspace", active.workspace.key) : null;
  const dragEnabled = isWeb && !compact && editable && edit === null;

  // ---------------------------------------------------------------- focus

  const pointerDownAt = useRef(0);
  const programmaticFocus = useRef(false);
  // The focus ring shows from Tab or arrow keys until the next pointer press.
  useEffect(
    () =>
      watchPointerDown(() => {
        pointerDownAt.current = Date.now();
        setKeyboardActive(false);
      }),
    [],
  );

  const focusRow = useCallback((key: string) => {
    setFocusedKey(key);
    programmaticFocus.current = true;
    try {
      focusNode(nodes.current.get(`focus:${key}`));
    } finally {
      programmaticFocus.current = false;
    }
  }, []);

  const rowByKeyRef = useRef(rowByKey);
  rowByKeyRef.current = rowByKey;
  const flushFocus = useCallback(() => {
    const key = pendingFocus.current;
    if (key === null || !rowByKeyRef.current.has(key)) return;
    pendingFocus.current = null;
    focusRow(key);
  }, [focusRow]);
  /** Focuses a row now if it is rendered, else as soon as it appears. */
  const focusSoon = useCallback(
    (key: string) => {
      pendingFocus.current = key;
      setTimeout(flushFocus, 0);
    },
    [flushFocus],
  );
  useEffect(flushFocus, [rowByKey, flushFocus]);

  // ---------------------------------------------------------------- layout ops

  const restore = useCallback(
    async (before: Layout, after: Layout) => {
      const result = await run({ type: "restore", layout: before, expected: after });
      if (!result.ok) show({ message: result.error, error: true });
    },
    [run, show],
  );

  const runLayout = useCallback(
    async (op: LayoutOp, done?: { message: string; undo: boolean }): Promise<boolean> => {
      const result = await run(op);
      if (!result.ok) {
        show({ message: result.error, error: true });
        return false;
      }
      // An older Undo would restore over this change.
      if (!done?.undo) dismissUndo();
      if (done)
        show({
          message: done.message,
          undo: done.undo ? () => void restore(result.before, result.after) : undefined,
        });
      return true;
    },
    [run, show, dismissUndo, restore],
  );

  /** Expands a folder and every folder above it. */
  const reveal = useCallback(
    (folderId: string | null) => {
      const keys: string[] = [];
      const seen = new Set<string>();
      let current = folderId;
      while (current !== null && !seen.has(current)) {
        seen.add(current);
        keys.push(rowKey("folder", current));
        current = layoutRef.current.folders.find((folder) => folder.id === current)?.parentId ?? null;
      }
      if (keys.length > 0) expandRows(keys);
    },
    [expandRows],
  );

  const moveTo = useCallback(
    async (subject: MoveSubject, folderId: string | null) => {
      const target =
        folderId === null
          ? "the top level"
          : quoted(layoutRef.current.folders.find((folder) => folder.id === folderId)?.name ?? "");
      const op: LayoutOp =
        subject.kind === "folder"
          ? { type: "moveFolder", folderId: subject.id, parentId: folderId }
          : { type: "placeProject", projectKey: subject.key, folderId };
      const ok = await runLayout(op, {
        message: `Moved ${quoted(subject.name)} to ${target}`,
        undo: true,
      });
      if (!ok) return;
      reveal(folderId);
      focusSoon(
        subject.kind === "folder" ? rowKey("folder", subject.id) : rowKey("project", subject.key),
      );
    },
    [runLayout, reveal, focusSoon],
  );

  const moveSubjectOf = useCallback(
    (subject: DragSubject): MoveSubject | null => {
      if (subject.kind === "folder") {
        const folder = layoutRef.current.folders.find((item) => item.id === subject.id);
        return folder ? { kind: "folder", id: folder.id, name: folder.name } : null;
      }
      const project = entities.projects.find((item) => item.key === subject.key);
      return project
        ? { kind: "project", key: project.key, name: project.name, folderId: subject.folderId }
        : null;
    },
    [entities.projects],
  );

  // ---------------------------------------------------------------- workspace actions

  const workspaceAction = useCallback(
    async (
      workspaceKey: string,
      failure: string,
      act: (handle: ReturnType<typeof paseo.workspaces.ref>) => Promise<unknown>,
    ) => {
      const ref = entities.workspaceRefs.get(workspaceKey);
      if (!ref) return;
      try {
        await act(paseo.workspaces.ref(ref));
      } catch (error) {
        show({ message: `${failure}: ${message(error)}`, error: true });
      }
    },
    [entities.workspaceRefs, paseo, show],
  );

  // ---------------------------------------------------------------- menus

  const menuRef = useRef(menu);
  menuRef.current = menu;

  /** Keyboard users get focus back on the row once its menu goes away. */
  const refocus = useCallback(
    (key: string) => {
      setTimeout(() => focusRow(key), 0);
    },
    [focusRow],
  );

  const closeMenu = useCallback(() => {
    const current = menuRef.current;
    if (!current) return;
    dismissed.current = { key: current.key, at: Date.now() };
    setMenu(null);
    if (current.keyboard) refocus(current.key);
  }, [refocus]);
  const pickerRef = useRef(picker);
  pickerRef.current = picker;
  const closePicker = useCallback(() => {
    const current = pickerRef.current;
    if (!current) return;
    setPicker(null);
    if (keyboardRef.current)
      refocus(
        current.subject.kind === "folder"
          ? rowKey("folder", current.subject.id)
          : rowKey("project", current.subject.key),
      );
  }, [refocus]);

  const toLocal = useCallback((place: (origin: { x: number; y: number }) => void) => {
    const node = root.current;
    if (!node) return;
    node.measureInWindow((x, y) => place({ x, y }));
  }, []);

  const rowAnchor = useCallback(
    (key: string, place: (anchor: Anchor) => void, offset = { x: 32, y: 0 }) => {
      const node = nodes.current.get(key);
      if (!node) {
        place({ kind: "point", x: 40, y: 40 });
        return;
      }
      node.measureInWindow((x, y, _width, height) =>
        toLocal((origin) =>
          place({ kind: "point", x: x - origin.x + offset.x, y: y - origin.y + height + offset.y }),
        ),
      );
    },
    [toLocal],
  );

  const openMenuForKeyboard = useCallback(
    (row: NodeRow) => {
      keyboardMenuAt.current = Date.now();
      setPicker(null);
      if (touch) {
        setMenu({ key: row.key, anchor: null, keyboard: true });
        return;
      }
      rowAnchor(row.key, (anchor) => setMenu({ key: row.key, anchor, keyboard: true }));
    },
    [touch, rowAnchor],
  );

  const openPicker = useCallback(
    (row: NodeRow) => {
      let subject: MoveSubject;
      if (row.kind === "folder") subject = { kind: "folder", id: row.node.id, name: row.node.name };
      else if (row.kind === "project")
        subject = {
          kind: "project",
          key: row.node.projectKey,
          name: row.node.name,
          folderId: row.node.folderId,
        };
      else return;
      if (touch) {
        setPicker({ subject, anchor: null });
        return;
      }
      rowAnchor(row.key, (anchor) => setPicker({ subject, anchor }), { x: 36, y: 2 });
    },
    [touch, rowAnchor],
  );

  const select = useCallback(
    (row: NodeRow, action: MenuAction) => {
      const opened = menuRef.current;
      setMenu(null);
      // These move focus to a field, picker or dialog of their own.
      const opensEditor =
        action === "rename" ||
        action === "move" ||
        action === "newSubfolder" ||
        action === "delete" ||
        action === "archive";
      const keyboard = opened?.keyboard ?? false;
      if (opened?.keyboard && !opensEditor) refocus(row.key);
      // On touch the menu is a sheet; let it finish closing before a field takes focus or the
      // next sheet presents.
      const next = (start: () => void) => {
        if (touch) setTimeout(start, SHEET_CLOSE_MS);
        else start();
      };
      switch (row.kind) {
        case "folder": {
          const folder = row.node;
          if (action === "newSubfolder") {
            reveal(folder.id);
            next(() => setEdit({ kind: "new", parentId: folder.id }));
          } else if (action === "rename")
            next(() =>
              setEdit({ kind: "folder", key: row.key, folderId: folder.id, initial: folder.name }),
            );
          else if (action === "move") next(() => openPicker(row));
          else if (action === "pin")
            void runLayout({ type: "pinFolder", folderId: folder.id, pinned: !folder.pinned });
          else if (action === "delete") {
            const parentName = parentFolderName(layoutRef.current, folder.id);
            // The row may be filtered by search; count what the folder really holds.
            const counts = directContents(treeRef.current, folder.id);
            const target = parentName === TOP_LEVEL ? "the top level" : quoted(parentName);
            const contents =
              counts.subfolders + counts.projects > 0 ? ` Contents moved up to ${target}.` : "";
            next(() =>
              setConfirm({
                confirmation: deleteFolderConfirmation({ name: folder.name, ...counts, parentName }),
                key: row.key,
                keyboard,
                focusAfter: folder.parentId === null ? null : rowKey("folder", folder.parentId),
                run: () =>
                  void runLayout(
                    { type: "deleteFolder", folderId: folder.id },
                    { message: `Deleted ${quoted(folder.name)}.${contents}`, undo: true },
                  ),
              }),
            );
          }
          return;
        }
        case "project": {
          const project = row.node;
          if (action === "newWorkspace") {
            const ref = entities.projectRefs.get(project.projectKey);
            if (ref) navigation.openProject(ref);
          } else if (action === "move") next(() => openPicker(row));
          else if (action === "removeFromFolder")
            void moveTo(
              { kind: "project", key: project.projectKey, name: project.name, folderId: project.folderId },
              null,
            );
          return;
        }
        case "workspace": {
          const workspace = row.node;
          if (action === "rename")
            next(() =>
              setEdit({
                kind: "workspace",
                key: row.key,
                workspaceKey: workspace.workspaceKey,
                initial: workspace.title,
              }),
            );
          else if (action === "pin")
            void workspaceAction(workspace.workspaceKey, "Couldn't change the pin", (handle) =>
              handle.setPinned(!workspace.pinned),
            );
          else if (action === "copyBranch" && workspace.branch) {
            const branch = workspace.branch;
            copyText(branch).then(
              () => show({ message: `Copied ${branch}` }),
              (error: unknown) =>
                show({ message: `Couldn't copy the branch: ${message(error)}`, error: true }),
            );
          } else if (action === "archive")
            next(() =>
              setConfirm({
                confirmation: archiveConfirmation(workspace.title),
                key: row.key,
                keyboard,
                focusAfter: row.parentKey,
                run: () =>
                  void workspaceAction(workspace.workspaceKey, "Couldn't archive", async (handle) => {
                    // archive() reports a refusal in `error` instead of throwing.
                    const result = await handle.archive();
                    if (result.error) throw new Error(result.error);
                  }),
              }),
            );
          return;
        }
      }
    },
    [
      touch,
      entities.projectRefs,
      moveTo,
      navigation,
      openPicker,
      refocus,
      reveal,
      runLayout,
      show,
      workspaceAction,
    ],
  );

  const confirmRef = useRef(confirm);
  confirmRef.current = confirm;
  const closeConfirm = useCallback(
    (confirmed: boolean) => {
      const current = confirmRef.current;
      if (!current) return;
      setConfirm(null);
      if (confirmed) current.run();
      if (!current.keyboard) return;
      if (!confirmed) refocus(current.key);
      else if (current.focusAfter !== null) focusSoon(current.focusAfter);
    },
    [refocus, focusSoon],
  );

  // ---------------------------------------------------------------- inline edits

  const saveEdit = useCallback(
    async (current: Edit, name: string, fromBlur: boolean) => {
      setEdit(null);
      let focus: string | null = null;
      if (current.kind === "new") {
        const id = newFolderId();
        const ok = await runLayout({ type: "createFolder", id, name, parentId: current.parentId });
        if (ok) focus = rowKey("folder", id);
      } else if (current.kind === "folder") {
        await runLayout({ type: "renameFolder", folderId: current.folderId, name });
        focus = current.key;
      } else {
        await workspaceAction(current.workspaceKey, "Couldn't rename", (handle) =>
          handle.setTitle(name),
        );
        focus = current.key;
      }
      if (focus && !fromBlur) focusSoon(focus);
    },
    [runLayout, workspaceAction, focusSoon],
  );

  const editRef = useRef(edit);
  editRef.current = edit;

  // A menu or edit whose row went away would otherwise block keyboard nav and drag for good.
  useEffect(() => {
    const stale = staleOpen(rowByKey, menu?.key ?? null, edit);
    if (stale.menu) setMenu(null);
    if (stale.edit) setEdit(null);
  }, [rowByKey, menu, edit]);
  const cancelEdit = useCallback((fromBlur: boolean) => {
    const current = editRef.current;
    setEdit(null);
    if (fromBlur) return;
    if (current && current.kind !== "new") focusSoon(current.key);
    else if (current?.parentId) focusSoon(rowKey("folder", current.parentId));
  }, [focusSoon]);

  // ---------------------------------------------------------------- keyboard

  const onKey = useCallback(
    (event: KeyInput) => {
      if (edit || menu || picker || confirm) return;
      const key = focusedKey;
      const row = key ? rowByKey.get(key) : undefined;
      if (event.key === "ArrowUp" && key !== null && key === nodeRows[0]?.key) {
        event.preventDefault();
        searchInput.current?.focus();
        return;
      }
      if (NAV_KEYS.has(event.key)) {
        event.preventDefault();
        setKeyboardActive(true);
        const action = navigate(nodeRows, key, event.key as NavKey);
        if (action?.type === "focus") focusRow(action.key);
        else if (action?.type === "toggle") setRowExpanded(action.key, action.expanded);
        return;
      }
      if (!row) return;
      if (event.key === "F2" && editable && row.kind !== "project") {
        event.preventDefault();
        select(row, "rename");
      } else if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
        event.preventDefault();
        setKeyboardActive(true);
        openMenuForKeyboard(row);
      }
    },
    [
      edit,
      menu,
      picker,
      confirm,
      focusedKey,
      rowByKey,
      nodeRows,
      focusRow,
      setRowExpanded,
      editable,
      select,
      openMenuForKeyboard,
    ],
  );

  // ---------------------------------------------------------------- row environment

  const handlers = {
    press(row: NodeRow) {
      setFocusedKey(row.key);
      if (row.kind === "workspace") {
        const ref = entities.workspaceRefs.get(row.node.workspaceKey);
        if (ref) navigation.openWorkspace(ref);
      } else setRowExpanded(row.key, !row.expanded);
    },
    toggle(row: NodeRow) {
      setFocusedKey(row.key);
      setRowExpanded(row.key, !row.expanded);
    },
    longPress(row: NodeRow) {
      setMenu({ key: row.key, anchor: null, keyboard: false });
    },
    openMenuAtPoint(row: NodeRow, point: ContextMenuPoint) {
      if (compact) return;
      if (point.keyboard) {
        if (Date.now() - keyboardMenuAt.current < 400) return;
        openMenuForKeyboard(row);
        return;
      }
      setPicker(null);
      setFocusedKey(row.key);
      toLocal((origin) =>
        setMenu({
          key: row.key,
          anchor: { kind: "point", x: point.x - origin.x, y: point.y - origin.y },
          keyboard: false,
        }),
      );
    },
    openMenuFromButton(row: NodeRow, button: View | null) {
      const last = dismissed.current;
      // The press that closed this row's menu shouldn't reopen it.
      if (last && last.key === row.key && Date.now() - last.at < 300) return;
      setPicker(null);
      setFocusedKey(row.key);
      if (touch || !button) {
        setMenu({ key: row.key, anchor: null, keyboard: false });
        return;
      }
      button.measureInWindow((x, y, width, height) =>
        toLocal((origin) =>
          setMenu({
            key: row.key,
            anchor: { kind: "rect", x: x - origin.x, y: y - origin.y, width, height },
            keyboard: false,
          }),
        ),
      );
    },
    focused(key: string) {
      setFocusedKey(key);
      if (
        focusFromKeyboard({
          now: Date.now(),
          pointerDownAt: pointerDownAt.current,
          programmatic: programmaticFocus.current,
        })
      )
        setKeyboardActive(true);
    },
    blurred(key: string) {
      setFocusedKey((current) => (current === key ? null : current));
    },
    register(key: string, node: View | null) {
      if (node) nodes.current.set(key, node);
      else nodes.current.delete(key);
    },
    dragStart(subject: DragSubject, key: string) {
      dragRef.current = { subject, key };
      setDrag({ subject, key });
      setMenu(null);
      setPicker(null);
    },
    dragEnd() {
      dragRef.current = null;
      setDrag(null);
      setDropTarget(null);
    },
    dropVerdict(folderId: string | null): DropVerdict | null {
      const current = dragRef.current;
      return current ? dropVerdict(layoutRef.current, current.subject, folderId) : null;
    },
    dropOver(target: string, verdict: DropVerdict) {
      setDropTarget((current) =>
        current?.target === target && current.verdict === verdict ? current : { target, verdict },
      );
    },
    dropLeave(target: string) {
      setDropTarget((current) => (current?.target === target ? null : current));
    },
    drop(folderId: string | null) {
      const current = dragRef.current;
      handlers.dragEnd();
      if (!current || dropVerdict(layoutRef.current, current.subject, folderId) !== "ok") return;
      const subject = moveSubjectOf(current.subject);
      if (subject) void moveTo(subject, folderId);
    },
  };
  const latest = useRef(handlers);
  latest.current = handlers;

  const environment = useMemo<RowEnvironment>(
    () => ({
      theme,
      compact,
      touch,
      dragEnabled,
      press: (row) => latest.current.press(row),
      toggle: (row) => latest.current.toggle(row),
      longPress: (row) => latest.current.longPress(row),
      openMenuAtPoint: (row, point) => latest.current.openMenuAtPoint(row, point),
      openMenuFromButton: (row, button) => latest.current.openMenuFromButton(row, button),
      focused: (key) => latest.current.focused(key),
      blurred: (key) => latest.current.blurred(key),
      register: (key, node) => latest.current.register(key, node),
      dragStart: (subject, key) => latest.current.dragStart(subject, key),
      dragEnd: () => latest.current.dragEnd(),
      dropVerdict: (folderId) => latest.current.dropVerdict(folderId),
      dropOver: (target, verdict) => latest.current.dropOver(target, verdict),
      dropLeave: (target) => latest.current.dropLeave(target),
      drop: (folderId) => latest.current.drop(folderId),
    }),
    [theme, compact, touch, dragEnabled],
  );

  // The toolbar and the space below the tree take drops for the top level. The space below
  // mounts only once the view state loads, hence `viewReady`.
  useEffect(() => {
    if (!dragEnabled || !viewReady) return;
    const cleanups = [
      [toolbar.current, TOOLBAR],
      [endArea.current, END],
    ].map(([node, target]) =>
      attachDropTarget(node, {
        verdict: () => environment.dropVerdict(null),
        onOver: (verdict) => environment.dropOver(target as string, verdict),
        onLeave: () => environment.dropLeave(target as string),
        onDrop: () => environment.drop(null),
      }),
    );
    return () => {
      for (const cleanup of cleanups) cleanup();
    };
  }, [dragEnabled, viewReady, environment]);

  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    // Drops call dragEnd themselves; this covers a drop elsewhere or an unmounted source.
    return watchDragEnd(() => setTimeout(() => environment.dragEnd(), 0));
  }, [dragging, environment]);

  // ---------------------------------------------------------------- search field

  useEffect(() => watchFindShortcut(root.current, () => searchInput.current?.focus()), []);

  const openFirstMatch = () => {
    const ref = search.firstWorkspace ? entities.workspaceRefs.get(search.firstWorkspace) : undefined;
    if (ref) navigation.openWorkspace(ref);
  };
  const onSearchKey = (event: { nativeEvent: { key: string }; preventDefault(): void }) => {
    const key = event.nativeEvent.key;
    if (key === "Escape") {
      event.preventDefault();
      if (query !== "") setQuery("");
      else searchInput.current?.blur();
    } else if (key === "ArrowDown") {
      const first = nodeRows[0];
      if (!first) return;
      event.preventDefault();
      setKeyboardActive(true);
      focusRow(first.key);
    }
  };

  // ---------------------------------------------------------------- render

  const muted = theme.colors.foregroundMuted;
  const tabbableKey =
    (focusedKey && rowByKey.has(focusedKey) ? focusedKey : null) ??
    (selectedKey && rowByKey.has(selectedKey) ? selectedKey : null) ??
    nodeRows[0]?.key ??
    null;
  const dropOn = (target: string) =>
    dropTarget?.target === target && dropTarget.verdict !== "noop" ? dropTarget.verdict : null;
  const dropBorder = (verdict: DropVerdict | null) =>
    verdict === "ok"
      ? theme.colors.accent
      : verdict === "bad"
        ? theme.colors.statusDanger
        : drag
          ? theme.colors.border
          : "transparent";

  const newFolderRow = (depth: number) =>
    edit?.kind === "new" ? (
      <View
        key="new-folder"
        style={{
          flexDirection: "row",
          alignItems: "flex-start",
          minHeight: compact ? 40 : 28,
          paddingVertical: compact ? 10 : 6,
          paddingLeft: 12 + depth * INDENT + 14,
          paddingRight: 12,
        }}
      >
        <View style={{ width: 14, height: 16, marginRight: 8, alignItems: "center", justifyContent: "center" }}>
          <Icon name="Folder" size={14} color={muted} />
        </View>
        <InlineName
          initial=""
          placeholder="New folder name"
          theme={theme}
          onSave={(name, fromBlur) => void saveEdit(edit, name, fromBlur)}
          onCancel={cancelEdit}
        />
      </View>
    ) : null;

  const renderedRows: ReactNode[] = [];
  if (edit?.kind === "new" && edit.parentId === null) renderedRows.push(newFolderRow(0));
  for (const row of rows) {
    if (row.kind === "empty") {
      const editingInside =
        edit?.kind === "new" && edit.parentId !== null && row.parentKey === rowKey("folder", edit.parentId);
      if (!editingInside)
        renderedRows.push(<EmptyRow key={row.key} depth={row.depth} label={row.label} theme={theme} />);
      continue;
    }
    const editing = edit && edit.kind !== "new" && edit.key === row.key ? edit : null;
    renderedRows.push(
      <Row
        key={row.key}
        row={row}
        selected={row.key === selectedKey}
        focused={keyboardActive && row.key === focusedKey}
        tabbable={row.key === tabbableKey}
        menuOpen={menu?.key === row.key}
        dragging={drag?.key === row.key}
        drop={dropOn(row.key)}
        highlight={search.matches.has(row.key) ? terms : null}
        agentLines={search.agentLines.get(row.key) ?? null}
        editor={
          editing ? (
            <InlineName
              initial={editing.initial}
              placeholder={editing.kind === "folder" ? "Folder name" : "Workspace name"}
              theme={theme}
              onSave={(name, fromBlur) => void saveEdit(editing, name, fromBlur)}
              onCancel={cancelEdit}
            />
          ) : undefined
        }
      />,
    );
    if (edit?.kind === "new" && row.kind === "folder" && edit.parentId === row.node.id && row.expanded)
      renderedRows.push(newFolderRow(row.depth + 1));
  }
  if (searching && rows.length === 0)
    renderedRows.push(<EmptyRow key="no-matches" depth={0} label="No matches" theme={theme} />);

  const menuRow = menu ? rowByKey.get(menu.key) : undefined;
  const menuEntries = menuRow
    ? menuFor(
        menuRow.kind === "folder"
          ? {
              kind: "folder",
              pinned: menuRow.node.pinned,
              parentName: parentFolderName(layout, menuRow.node.id),
            }
          : menuRow.kind === "project"
            ? { kind: "project", placed: menuRow.node.folderId !== null }
            : menuRow.kind === "workspace"
              ? { kind: "workspace", pinned: menuRow.node.pinned, branch: menuRow.node.branch }
              : { kind: "project", placed: false },
      ).filter(
        (entry) =>
          editable ||
          entry.type === "separator" ||
          !(menuRow.kind === "project" && (entry.id === "move" || entry.id === "removeFromFolder")),
      )
    : [];
  const menuList =
    menuRow ? (
      <MenuList
        title={touch ? null : rowName(menuRow)}
        entries={menuEntries}
        theme={theme}
        compact={touch}
        autoFocus={menu?.keyboard ?? false}
        onSelect={(action) => select(menuRow, action)}
        onClose={closeMenu}
      />
    ) : null;

  const pickerSubject = picker?.subject;
  const pickerList = pickerSubject ? (
    <FolderPickerList
      title={touch ? null : `Move ${quoted(pickerSubject.name)} to…`}
      options={folderOptions(
        layout,
        pickerSubject.kind === "folder"
          ? {
              current: layout.folders.find((folder) => folder.id === pickerSubject.id)?.parentId ?? null,
              exclude: pickerSubject.id,
            }
          : { current: pickerSubject.folderId },
      )}
      footer={
        pickerSubject.kind === "folder"
          ? `${quoted(pickerSubject.name)} and its subfolders are hidden: a folder can't move into itself.`
          : null
      }
      theme={theme}
      compact={touch}
      onSelect={(folderId) => {
        setPicker(null);
        void moveTo(pickerSubject, folderId);
      }}
      onClose={closePicker}
    />
  ) : null;

  const banner =
    settings.status === "invalid" || settings.status === "error" ? (
      <View
        style={{
          margin: 8,
          padding: 10,
          gap: 8,
          borderRadius: 8,
          borderWidth: 1,
          borderColor: theme.colors.statusDanger,
          backgroundColor: theme.colors.surface1,
        }}
      >
        <Text style={{ color: theme.colors.foreground, fontSize: 12, lineHeight: 16 }}>
          {settings.status === "invalid"
            ? `Saved folders are invalid: ${settings.error}`
            : `Couldn't load folders: ${settings.error}`}
        </Text>
        <View style={{ flexDirection: "row", gap: 8, flexWrap: "wrap" }}>
          {settings.status === "error" ? (
            <BannerButton label="Retry" theme={theme} onPress={() => void settings.reload()} />
          ) : confirmReset ? (
            <>
              <BannerButton
                label="Delete all folders"
                danger
                theme={theme}
                onPress={() => {
                  setConfirmReset(false);
                  void settings.reset();
                }}
              />
              <BannerButton label="Cancel" theme={theme} onPress={() => setConfirmReset(false)} />
            </>
          ) : (
            <BannerButton label="Reset folders…" theme={theme} onPress={() => setConfirmReset(true)} />
          )}
        </View>
      </View>
    ) : null;

  const toolbarDrop = dropOn(TOOLBAR);
  return (
    <View
      ref={root}
      collapsable={false}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setSize((current) =>
          current.width === width && current.height === height ? current : { width, height },
        );
      }}
      style={{ flex: 1, minHeight: 0 }}
    >
      <View
        ref={toolbar}
        collapsable={false}
        style={{
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 6,
          height: compact ? 40 : 32,
          marginTop: 4,
          marginHorizontal: 4,
          paddingLeft: 4,
          paddingRight: 4,
          borderRadius: 6,
          borderWidth: 1,
          borderColor: dropBorder(toolbarDrop),
          backgroundColor: toolbarDrop === "ok" ? theme.colors.surface2 : undefined,
        }}
      >
        {drag ? (
          <View style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 6 }}>
            <Icon name="ArrowUpFromLine" size={12} color={muted} />
            <Text selectable={false} style={{ color: muted, fontSize: 11 }}>
              Move to top level
            </Text>
          </View>
        ) : (
          <>
            <View
              style={{
                flex: 1,
                minWidth: 0,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                height: compact ? 32 : 24,
                paddingLeft: 8,
                paddingRight: 2,
                borderRadius: 6,
                backgroundColor: theme.colors.surface1,
              }}
            >
              <Icon name="Search" size={12} color={muted} />
              <TextInput
                ref={searchInput}
                value={query}
                onChangeText={setQuery}
                placeholder="Search"
                placeholderTextColor={muted}
                accessibilityLabel="Search folders, projects, workspaces and agents"
                autoCapitalize="none"
                autoCorrect={false}
                spellCheck={false}
                returnKeyType="search"
                submitBehavior="submit"
                blurOnSubmit={false}
                onFocus={() => {
                  setMenu(null);
                  setPicker(null);
                }}
                onKeyPress={onSearchKey}
                onSubmitEditing={openFirstMatch}
                style={{
                  flex: 1,
                  minWidth: 0,
                  height: "100%",
                  paddingVertical: 0,
                  paddingHorizontal: 0,
                  color: theme.colors.foreground,
                  fontSize: compact ? 14 : 12,
                  ...(Platform.OS === "web" ? ({ outlineStyle: "none" } as object) : {}),
                }}
              />
              {query !== "" ? (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Clear search"
                  focusable={false}
                  hitSlop={6}
                  onPress={() => {
                    setQuery("");
                    searchInput.current?.focus();
                  }}
                  style={{
                    width: compact ? 28 : 20,
                    height: compact ? 28 : 20,
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <Icon name="X" size={12} color={muted} />
                </Pressable>
              ) : null}
            </View>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="New folder"
              disabled={!editable}
              onPress={() => setEdit({ kind: "new", parentId: null })}
              style={(state) => ({
                flexDirection: "row",
                alignItems: "center",
                gap: 5,
                height: compact ? 32 : 24,
                paddingHorizontal: 8,
                borderRadius: 6,
                opacity: editable ? 1 : 0.5,
                backgroundColor:
                  (state as { hovered?: boolean }).hovered || state.pressed
                    ? theme.colors.surface1
                    : undefined,
              })}
            >
              <Icon name="FolderPlus" size={13} color={muted} />
              <Text selectable={false} style={{ color: muted, fontSize: 11 }}>
                New folder
              </Text>
            </Pressable>
          </>
        )}
      </View>
      {banner}
      {settings.status === "loading" || !viewReady ? (
        <Loading />
      ) : (
        <ScrollView
          style={{ flex: 1 }}
          contentContainerStyle={{ flexGrow: 1, paddingTop: 2, paddingHorizontal: 4, paddingBottom: 8 }}
          scrollEventThrottle={16}
          onScroll={() => {
            if (menu) closeMenu();
            if (picker && !touch) closePicker();
          }}
          keyboardShouldPersistTaps="handled"
        >
          <RowContext.Provider value={environment}>
            <View {...(isWeb && !compact ? keyDownProps(onKey) : {})} accessibilityLabel="Folders and projects">
              {renderedRows}
            </View>
          </RowContext.Provider>
          <View
            ref={endArea}
            collapsable={false}
            style={{
              flexGrow: 1,
              minHeight: 32,
              marginTop: drag ? 4 : 0,
              borderRadius: 6,
              borderWidth: 1,
              borderColor: dropBorder(dropOn(END)),
              backgroundColor: dropOn(END) === "ok" ? theme.colors.surface2 : undefined,
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            {drag ? (
              <Text selectable={false} style={{ color: muted, fontSize: 11 }}>
                Top level
              </Text>
            ) : null}
          </View>
        </ScrollView>
      )}
      {toast ? <Toast toast={toast} theme={theme} onHide={hide} /> : null}
      {menu && menuRow && menuList ? (
        touch || !menu.anchor ? (
          <Sheet title={rowName(menuRow)} onClose={closeMenu}>
            {menuList}
          </Sheet>
        ) : (
          <Popover
            anchor={menu.anchor}
            bounds={size}
            theme={theme}
            label={`Actions for ${rowName(menuRow)}`}
            onClose={closeMenu}
          >
            {menuList}
          </Popover>
        )
      ) : null}
      {confirm ? (
        <ConfirmDialog
          confirmation={confirm.confirmation}
          theme={theme}
          touch={touch}
          onConfirm={() => closeConfirm(true)}
          onCancel={() => closeConfirm(false)}
        />
      ) : null}
      {picker && pickerList ? (
        touch || !picker.anchor ? (
          <Sheet title={`Move ${quoted(picker.subject.name)} to…`} onClose={closePicker}>
            {pickerList}
          </Sheet>
        ) : (
          <Popover
            anchor={picker.anchor}
            bounds={size}
            theme={theme}
            width={260}
            label="Move to"
            onClose={closePicker}
          >
            {pickerList}
          </Popover>
        )
      ) : null}
    </View>
  );
}

function BannerButton({
  label,
  danger,
  theme,
  onPress,
}: {
  label: string;
  danger?: boolean;
  theme: PluginSidebarViewProps["theme"];
  onPress(): void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={{
        paddingHorizontal: 10,
        paddingVertical: Platform.OS === "web" ? 4 : 8,
        borderRadius: 6,
        borderWidth: 1,
        borderColor: danger ? theme.colors.statusDanger : theme.colors.border,
      }}
    >
      <Text style={{ color: danger ? theme.colors.statusDanger : theme.colors.foreground, fontSize: 12 }}>
        {label}
      </Text>
    </Pressable>
  );
}
