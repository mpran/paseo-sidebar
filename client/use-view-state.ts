import { useSettings } from "@getpaseo/plugin/client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { type Layout, viewSettings } from "../shared/layout";
import { defaultExpanded } from "../shared/tree";

const SAVE_DELAY_MS = 300;

/**
 * Expanded rows, kept per device. Until the first toggle the stored document (or, on first run,
 * every folder) decides; after it, this session's set is the source of truth and is saved with
 * a 300 ms debounce. If the device document can't be read, expansion stays in memory.
 */
export function useViewState(layout: Layout) {
  const settings = useSettings(viewSettings);
  const [local, setLocal] = useState<ReadonlySet<string> | null>(null);
  const latest = useRef(settings);
  latest.current = settings;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // useSettings parses a new `values` object on every render; the revision tracks its content.
  const revision = settings.status === "ready" ? settings.revision : null;
  const stored = useMemo(
    () => (settings.status === "ready" ? settings.values.expanded : undefined),
    [settings.status, revision],
  );
  const expanded = useMemo<ReadonlySet<string>>(
    () => local ?? (stored ? new Set(stored) : defaultExpanded(layout)),
    [local, stored, layout],
  );
  const current = useRef(expanded);
  current.current = expanded;

  const pending = useRef<ReadonlySet<string> | null>(null);
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    const next = pending.current;
    pending.current = null;
    const state = latest.current;
    if (next === null || (state.status !== "ready" && state.status !== "invalid")) return;
    void state.save({ expanded: [...next] }, state.revision);
  }, []);
  const persist = useCallback(
    (next: ReadonlySet<string>) => {
      pending.current = next;
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, SAVE_DELAY_MS);
    },
    [flush],
  );

  // Switching views or closing the sidebar inside the debounce still saves.
  useEffect(() => flush, [flush]);

  const update = useCallback(
    (change: (draft: Set<string>) => void) => {
      const next = new Set(current.current);
      change(next);
      current.current = next;
      setLocal(next);
      persist(next);
    },
    [persist],
  );

  const setExpanded = useCallback(
    (key: string, value: boolean) =>
      update((draft) => {
        if (value) draft.add(key);
        else draft.delete(key);
      }),
    [update],
  );
  const expand = useCallback(
    (keys: readonly string[]) =>
      update((draft) => {
        for (const key of keys) draft.add(key);
      }),
    [update],
  );

  return { expanded, setExpanded, expand, ready: settings.status !== "loading" };
}
