import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  type Layout,
  type ViewPrefs,
  type ViewState,
  mergeViewPatch,
  viewPrefs,
  viewSettings,
} from "../shared/layout";
import { defaultExpanded } from "../shared/tree";
import { DEFAULT_COLLAPSED, setHeaderCollapsed } from "../shared/views";

const SAVE_DELAY_MS = 300;
const SAVE_ATTEMPTS = 3;
const RETRY_DELAY_MS = 150;

/**
 * The device `view` document: expanded rows, collapsed and opened section headers, the view mode
 * and the Display choices. Until a field changes the stored document (or its default) decides; after
 * that, this session's value is the source of truth. Changes save together with a 300 ms
 * debounce, the whole document at once so no field overwrites another, after `prune`. If the
 * device document can't be read, everything stays in memory.
 */
export function useViewState(layout: Layout, prune: (state: ViewState) => ViewState = (state) => state) {
  const settings = useSettings(viewSettings);
  const pruneRef = useRef(prune);
  pruneRef.current = prune;
  const [local, setLocal] = useState<ViewState>({});
  const latest = useRef(settings);
  latest.current = settings;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // useSettings parses a new `values` object on every render; the revision tracks its content.
  const revision = settings.status === "ready" ? settings.revision : null;
  const stored = useMemo<ViewState>(
    () => (settings.status === "ready" ? settings.values : {}),
    [settings.status, revision],
  );
  const state = useMemo<ViewState>(() => ({ ...stored, ...local }), [stored, local]);

  const expanded = useMemo<ReadonlySet<string>>(
    () => (state.expanded ? new Set(state.expanded) : defaultExpanded(layout)),
    [state.expanded, layout],
  );
  const expandedRef = useRef(expanded);
  expandedRef.current = expanded;
  const collapsed = useMemo<ReadonlySet<string>>(
    () => new Set(state.collapsed ?? DEFAULT_COLLAPSED),
    [state.collapsed],
  );
  const opened = useMemo<ReadonlySet<string>>(() => new Set(state.opened ?? []), [state.opened]);
  // The header lists as last set, so toggles in one render don't overwrite each other.
  const headers = useRef({ collapsed: [...collapsed], opened: [...opened] });
  headers.current = { collapsed: [...collapsed], opened: [...opened] };
  const { mode, groupBy, shownAbove, folderStatus, density } = viewPrefs(state);
  const prefs = useMemo<ViewPrefs>(
    () => ({ mode, groupBy, shownAbove, folderStatus, density }),
    [mode, groupBy, shownAbove, folderStatus, density],
  );

  /** The fields this session changed and hasn't saved yet. */
  const pending = useRef<ViewState | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  /**
   * Saves the pending fields, one save at a time. Each attempt merges them into the latest stored
   * document, so a change made before the document loaded, or a retry after another window
   * saved, keeps the stored fields it didn't change. A refused save (a stale revision while the
   * previous save's result hasn't rendered yet) retries with the newest revision; if it still
   * fails, the fields stay pending for the next change or load.
   */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current === null) return;
    saving.current = saving.current.then(async () => {
      const patch = pending.current;
      if (patch === null) return;
      for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
        if (attempt > 0) await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        // Read after any wait: a re-render may have brought a newer revision.
        const state = latest.current;
        if (state.status !== "ready" && state.status !== "invalid") return;
        const stored = state.status === "ready" ? state.values : {};
        const saved = await state
          .save(pruneRef.current(mergeViewPatch(stored, patch)), state.revision)
          .catch(() => false);
        if (saved) {
          if (pending.current === patch) pending.current = null;
          return;
        }
      }
    });
  }, []);

  // Switching views or closing the sidebar inside the debounce still saves.
  useEffect(() => flush, [flush]);
  // A change made before the document loaded saves once it has.
  useEffect(() => {
    if (settings.status === "ready" || settings.status === "invalid") flush();
  }, [settings.status, flush]);

  const update = useCallback(
    (patch: ViewState) => {
      setLocal((previous) => ({ ...previous, ...patch }));
      pending.current = { ...pending.current, ...patch };
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  const changeExpanded = useCallback(
    (change: (draft: Set<string>) => void) => {
      const next = new Set(expandedRef.current);
      change(next);
      expandedRef.current = next;
      update({ expanded: [...next] });
    },
    [update],
  );
  const setExpanded = useCallback(
    (key: string, value: boolean) =>
      changeExpanded((draft) => {
        if (value) draft.add(key);
        else draft.delete(key);
      }),
    [changeExpanded],
  );
  const expand = useCallback(
    (keys: readonly string[]) =>
      changeExpanded((draft) => {
        for (const key of keys) draft.add(key);
      }),
    [changeExpanded],
  );
  /** Default-open headers record a close in `collapsed`; default-collapsed ones an open in `opened`. */
  const setCollapsed = useCallback(
    (key: string, value: boolean, defaultCollapsed?: boolean) => {
      const next = setHeaderCollapsed(headers.current, key, value, defaultCollapsed);
      headers.current = next;
      update(next);
    },
    [update],
  );
  const setPrefs = useCallback((patch: Partial<ViewPrefs>) => update(patch), [update]);

  return {
    expanded,
    setExpanded,
    expand,
    collapsed,
    opened,
    setCollapsed,
    prefs,
    setPrefs,
    ready: settings.status !== "loading",
  };
}
