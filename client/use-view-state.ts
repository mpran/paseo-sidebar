import { useSettings } from "@getpaseo/plugin/client";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Baseline, catchupSettings } from "../shared/catchup";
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
  const { mode, groupBy, shownAbove, folderStatus, density, background } = viewPrefs(state);
  const prefs = useMemo<ViewPrefs>(
    () => ({ mode, groupBy, shownAbove, folderStatus, density, background }),
    [mode, groupBy, shownAbove, folderStatus, density, background],
  );

  /** The fields this session changed and hasn't saved yet. */
  const pending = useRef<ViewState | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());
  /**
   * Saves the pending fields, one save at a time. Each attempt merges them into the latest stored
   * document, so a change made before the document loaded, or a retry after another window
   * saved, keeps the stored fields it didn't change. A refused save (a stale revision, after
   * another window saved or while the previous save's result hasn't rendered yet) reloads the
   * document once and retries with the newest revision; if it still fails, the fields stay
   * pending for the next change or load.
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
        if (attempt === 0) await state.reload().catch(() => {});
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

/**
 * The device `catchup` document: Catch up's baseline, replaced whole by Mark all seen, a row's
 * Seen and the first run. Writes save with the same 300 ms debounce, reload and retries as `view`. Until
 * this session writes, the stored baseline decides; after that, the session's. Only a ready
 * document is saved over: an invalid or unreadable one is left as it is. If a save fails, the
 * baseline stays in memory for the session.
 */
function useCatchupBaseline() {
  const settings = useSettings(catchupSettings);
  const latest = useRef(settings);
  latest.current = settings;
  const revision = settings.status === "ready" ? settings.revision : null;
  const stored = useMemo<Baseline | undefined>(
    () => (settings.status === "ready" ? settings.values.baseline : undefined),
    [settings.status, revision],
  );
  const [local, setLocal] = useState<{ baseline: Baseline } | null>(null);
  const baseline = local ? local.baseline : stored;
  /** The baseline as last written, ahead of the render that shows it. */
  const current = useRef(baseline);
  current.current = local ? local.baseline : stored;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pending = useRef<Baseline | null>(null);
  const saving = useRef<Promise<void>>(Promise.resolve());

  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (pending.current === null) return;
    saving.current = saving.current.then(async () => {
      const next = pending.current;
      if (next === null) return;
      for (let attempt = 0; attempt < SAVE_ATTEMPTS; attempt += 1) {
        if (attempt > 0) await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
        const state = latest.current;
        if (state.status !== "ready") return;
        const saved = await state.save({ baseline: next }, state.revision).catch(() => false);
        if (saved) {
          if (pending.current === next) pending.current = null;
          return;
        }
        if (attempt === 0) await state.reload().catch(() => {});
      }
    });
  }, []);

  useEffect(() => flush, [flush]);
  useEffect(() => {
    if (settings.status === "ready") flush();
  }, [settings.status, flush]);

  const write = useCallback(
    (next: Baseline) => {
      current.current = next;
      setLocal({ baseline: next });
      pending.current = next;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );
  const read = useCallback(() => current.current, []);

  const error = settings.status === "invalid" || settings.status === "error" ? settings.error : null;
  return { baseline, read, write, status: settings.status, error };
}

export type CatchupDoc = ReturnType<typeof useCatchupBaseline>;

/** The `catchup` document before `CatchupDocument` reports it, or after it unmounts. */
export const NO_CATCHUP: CatchupDoc = {
  baseline: undefined,
  read: () => undefined,
  write: () => {},
  status: "loading",
  error: null,
};

/**
 * Holds the `catchup` document while mounted and reports it through `onChange`. Mounted only while
 * Catch up shows, so other modes don't read or parse the baseline; unmounting saves a pending
 * write. `onChange` must be stable: the component renders only when the document changes.
 */
export const CatchupDocument = memo(function CatchupDocument({
  onChange,
}: {
  onChange(doc: CatchupDoc): void;
}): null {
  const { baseline, read, write, status, error } = useCatchupBaseline();
  useLayoutEffect(
    () => onChange({ baseline, read, write, status, error }),
    [onChange, baseline, read, write, status, error],
  );
  useLayoutEffect(() => () => onChange(NO_CATCHUP), [onChange]);
  return null;
});
