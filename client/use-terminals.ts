import { type TerminalRef, useHosts, useTerminals } from "@getpaseo/plugin/client";
import {
  Component,
  type ReactNode,
  createElement,
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import type { TerminalInfo } from "../shared/cleanup";
import { retryDelay } from "../shared/pr";

// Live terminals per workspace for Cleanup. `useTerminals` throws for a host without the
// `terminalCollection` feature; each host reads inside its own boundary, so such a host just
// contributes no terminals, Cleanup counts its scripts only and says its terminals are unknown.
// The boundary tries again with backoff; a host going offline and back mounts a fresh one. No bar.

interface HostEntry {
  workspaceKey: string;
  terminal: TerminalInfo;
  ref: TerminalRef;
}

type Report = (hostId: string, entries: readonly HostEntry[] | null) => void;

export interface TerminalData {
  /** Live terminals by workspace ref key. */
  byWorkspace: ReadonlyMap<string, readonly TerminalInfo[]>;
  /** Terminal refs by ref key, for Kill. */
  refs: ReadonlyMap<string, TerminalRef>;
  /** Hosts whose terminals are listed; any other host's are unknown. */
  known: ReadonlySet<string>;
}

function HostTerminals({ hostId, report }: { hostId: string; report: Report }): null {
  const groups = useTerminals({
    hosts: [hostId],
    groupBy: (terminal) => ({ key: terminal.ref.key, title: terminal.workspace.key }),
  });
  useEffect(() => {
    const entries: HostEntry[] = [];
    for (const group of groups) {
      const ref = group.items[0];
      if (!ref || group.title === null) continue;
      entries.push({ workspaceKey: group.title, terminal: { key: ref.key, id: ref.id }, ref });
    }
    report(hostId, entries);
  }, [groups, hostId, report]);
  useEffect(() => () => report(hostId, null), [hostId, report]);
  return null;
}

/** A host whose terminals can't be read contributes none, until a retry reads them. */
class HostBoundary extends Component<
  { hostId: string; report: Report; children?: ReactNode },
  { failed: boolean }
> {
  override state = { failed: false };
  private attempt = 0;
  private retry: ReturnType<typeof setTimeout> | null = null;

  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }

  override componentDidCatch(): void {
    this.props.report(this.props.hostId, null);
    if (this.retry !== null) clearTimeout(this.retry);
    this.retry = setTimeout(() => {
      this.retry = null;
      this.setState({ failed: false });
    }, retryDelay(this.attempt));
    this.attempt += 1;
  }

  override componentWillUnmount(): void {
    if (this.retry !== null) clearTimeout(this.retry);
  }

  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

const NO_DATA: TerminalData = { byWorkspace: new Map(), refs: new Map(), known: new Set() };

/**
 * Every online host's live terminals while `enabled`. Returns the data and the element that
 * subscribes; render the element only while enabled, so terminals aren't observed otherwise.
 */
export function useTerminalData(enabled: boolean): { data: TerminalData; feeds: ReactNode } {
  const [hosts, setHosts] = useState<ReadonlyMap<string, readonly HostEntry[]>>(new Map());
  const report = useCallback<Report>((hostId, entries) => {
    setHosts((current) => {
      if (entries === null && !current.has(hostId)) return current;
      const next = new Map(current);
      if (entries === null) next.delete(hostId);
      else next.set(hostId, entries);
      return next;
    });
  }, []);
  const online = useHosts()
    .filter((host) => host.status === "online")
    .map((host) => host.serverId);
  const data = useMemo<TerminalData>(() => {
    if (!enabled || hosts.size === 0) return NO_DATA;
    const byWorkspace = new Map<string, TerminalInfo[]>();
    const refs = new Map<string, TerminalRef>();
    for (const entries of hosts.values())
      for (const entry of entries) {
        const list = byWorkspace.get(entry.workspaceKey);
        if (list) list.push(entry.terminal);
        else byWorkspace.set(entry.workspaceKey, [entry.terminal]);
        refs.set(entry.terminal.key, entry.ref);
      }
    return { byWorkspace, refs, known: new Set(hosts.keys()) };
  }, [enabled, hosts]);
  const feeds = enabled
    ? online.map((hostId) =>
        createElement(
          HostBoundary,
          { key: hostId, hostId, report },
          createElement(HostTerminals, { hostId, report }),
        ),
      )
    : null;
  return { data, feeds };
}
