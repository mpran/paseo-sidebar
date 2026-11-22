import { Platform } from "react-native";
import { isFindShortcut } from "../shared/keyboard";

// Web-only DOM access lives here. Every export is a no-op on iOS and Android. The plugin
// typechecks without the DOM library, so declare only what this module touches.

type Listener = (event: never) => void;
interface Target {
  addEventListener(type: string, listener: Listener, capture?: boolean): void;
  removeEventListener(type: string, listener: Listener, capture?: boolean): void;
}
interface DomNode extends Target {
  contains(node: unknown): boolean;
  focus(options?: { preventScroll?: boolean }): void;
  setAttribute(name: string, value: string): void;
  removeAttribute(name: string): void;
  draggable: boolean;
}
interface DataTransfer {
  effectAllowed: string;
  dropEffect: string;
  readonly types: ArrayLike<string>;
  setData(format: string, data: string): void;
}
interface DomDragEvent {
  readonly target: unknown;
  readonly relatedTarget: unknown;
  readonly dataTransfer: DataTransfer | null;
  preventDefault(): void;
  stopPropagation(): void;
}
interface DomKeyEvent {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly metaKey: boolean;
  readonly ctrlKey: boolean;
  readonly altKey: boolean;
  readonly target: unknown;
  preventDefault(): void;
  stopPropagation(): void;
}
interface DomPointerEvent {
  readonly target: unknown;
}

declare const document: Target & { hasFocus(): boolean; readonly activeElement: unknown };
declare const window: Target;
declare const navigator: { readonly userAgent?: string; readonly platform?: string } | undefined;

export const isWeb = Platform.OS === "web";

function asNode(node: unknown): DomNode | null {
  if (!isWeb || typeof node !== "object" || node === null) return null;
  return "addEventListener" in node && "contains" in node ? (node as DomNode) : null;
}

export interface ContextMenuPoint {
  x: number;
  y: number;
  /** Opened with Shift+F10 or the menu key rather than the mouse. */
  keyboard: boolean;
}

/**
 * Props for a React Native view that opens our own menu on right-click. `onContextMenu` is
 * web-only and untyped in React Native, the same way Paseo's context-menu.tsx uses it.
 */
export function contextMenuProps(open: (point: ContextMenuPoint) => void): object {
  if (!isWeb) return {};
  return {
    onContextMenu(event: {
      clientX?: number;
      clientY?: number;
      button?: number;
      ctrlKey?: boolean;
      preventDefault?: () => void;
      stopPropagation?: () => void;
    }) {
      event.preventDefault?.();
      event.stopPropagation?.();
      // Shift+F10 and the menu key fire with button 0; so does Ctrl+click on macOS.
      const keyboard = event.button !== 2 && !event.ctrlKey;
      open({ x: event.clientX ?? 0, y: event.clientY ?? 0, keyboard });
    },
  };
}

/** Suppresses the browser menu on a view without opening ours, e.g. the inline input. */
export function blockContextMenuProps(): object {
  if (!isWeb) return {};
  return { onContextMenu: (event: { stopPropagation?: () => void }) => event.stopPropagation?.() };
}

export interface KeyInput {
  key: string;
  shiftKey: boolean;
  preventDefault(): void;
}

/** Keyboard events bubble from the focused row to the view that receives these props. */
export function keyDownProps(handle: (event: KeyInput) => void): object {
  if (!isWeb) return {};
  return {
    onKeyDown(event: DomKeyEvent) {
      handle({
        key: event.key,
        shiftKey: event.shiftKey,
        preventDefault: () => {
          event.preventDefault();
          event.stopPropagation();
        },
      });
    },
  };
}

/**
 * Props for a scroll view that call `onWheel` when the user scrolls with a wheel or trackpad.
 * Unlike `onScroll`, a scroll the content's own resizing causes doesn't fire it.
 */
export function wheelProps(onWheel: () => void): object {
  if (!isWeb) return {};
  return { onWheel };
}

/** The browser's hover tooltip on a view's DOM node; null removes it. No-op on native. */
export function setTooltip(node: unknown, text: string | null): void {
  const element = asNode(node);
  if (!element) return;
  if (text === null || text === "") element.removeAttribute("title");
  else element.setAttribute("title", text);
}

export function focusNode(node: unknown): void {
  asNode(node)?.focus({ preventScroll: false });
}

/** Whether focus is on `node` or inside it. Always false on native. */
export function hasFocusWithin(node: unknown): boolean {
  const target = asNode(node);
  return target !== null && target.contains(document.activeElement);
}

/** False while another window or app has focus, e.g. after Cmd-Tab. Always true on native. */
export function windowHasFocus(): boolean {
  return isWeb ? document.hasFocus() : true;
}

/** Calls `listener` on every pointer press in the document, before focus moves. Returns cleanup. */
export function watchPointerDown(listener: () => void): () => void {
  if (!isWeb) return () => {};
  document.addEventListener("pointerdown", listener, true);
  return () => document.removeEventListener("pointerdown", listener, true);
}

/**
 * Calls `dismiss` on a press outside `node`, Escape, a resize or the window losing focus. Scrolls
 * elsewhere in the app don't dismiss; the view closes its menus when its own list scrolls.
 * Returns cleanup.
 */
export function watchDismiss(node: unknown, dismiss: () => void): () => void {
  if (!isWeb) return () => {};
  const inside = (target: unknown) => asNode(node)?.contains(target) ?? false;
  const onPointer = (event: DomPointerEvent) => {
    if (!inside(event.target)) dismiss();
  };
  const onKey = (event: DomKeyEvent) => {
    if (event.key !== "Escape") return;
    event.preventDefault();
    event.stopPropagation();
    dismiss();
  };
  document.addEventListener("pointerdown", onPointer, true);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("resize", dismiss);
  window.addEventListener("blur", dismiss);
  return () => {
    document.removeEventListener("pointerdown", onPointer, true);
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("resize", dismiss);
    window.removeEventListener("blur", dismiss);
  };
}

// A type of our own, so a row dropped on Paseo's composer doesn't insert text.
const DRAG_TYPE = "application/x-custom-folders";

function carriesOurType(event: DomDragEvent): boolean {
  const types = event.dataTransfer?.types;
  return types ? Array.from(types).includes(DRAG_TYPE) : false;
}

/** HTML5 drag source on a view's DOM node, as Paseo's own file drags do. Returns cleanup. */
export function attachDragSource(
  node: unknown,
  handlers: { payload: string; onStart(): void; onEnd(): void },
): () => void {
  const element = asNode(node);
  if (!element) return () => {};
  element.draggable = true;
  const onStart = (event: DomDragEvent) => {
    event.stopPropagation();
    if (event.dataTransfer) {
      event.dataTransfer.effectAllowed = "move";
      // Firefox starts a drag only when data is set.
      event.dataTransfer.setData(DRAG_TYPE, handlers.payload);
    }
    // Let the browser snapshot the drag image before the row restyles.
    setTimeout(handlers.onStart, 0);
  };
  const onEnd = () => handlers.onEnd();
  element.addEventListener("dragstart", onStart);
  element.addEventListener("dragend", onEnd);
  return () => {
    element.draggable = false;
    element.removeEventListener("dragstart", onStart);
    element.removeEventListener("dragend", onEnd);
  };
}

export type DropVerdict = "ok" | "bad" | "noop";

/**
 * HTML5 drop target. Drags without our type, or while `verdict` returns null (no drag of ours is
 * active), pass through untouched, e.g. files and text. Returns cleanup.
 */
export function attachDropTarget(
  node: unknown,
  handlers: {
    verdict(): DropVerdict | null;
    onOver(verdict: DropVerdict): void;
    onLeave(): void;
    onDrop(): void;
  },
): () => void {
  const element = asNode(node);
  if (!element) return () => {};
  const onOver = (event: DomDragEvent) => {
    if (!carriesOurType(event)) return;
    const verdict = handlers.verdict();
    if (verdict === null) return;
    event.stopPropagation();
    if (verdict === "ok") {
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "move";
    } else if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
    handlers.onOver(verdict);
  };
  const onLeave = (event: DomDragEvent) => {
    if (!carriesOurType(event) || handlers.verdict() === null) return;
    if (!element.contains(event.relatedTarget)) handlers.onLeave();
  };
  const onDrop = (event: DomDragEvent) => {
    if (!carriesOurType(event) || handlers.verdict() === null) return;
    event.preventDefault();
    event.stopPropagation();
    handlers.onDrop();
  };
  element.addEventListener("dragenter", onOver);
  element.addEventListener("dragover", onOver);
  element.addEventListener("dragleave", onLeave);
  element.addEventListener("drop", onDrop);
  return () => {
    element.removeEventListener("dragenter", onOver);
    element.removeEventListener("dragover", onOver);
    element.removeEventListener("dragleave", onLeave);
    element.removeEventListener("drop", onDrop);
  };
}

/** Ends our drag state even if the source row unmounted mid-drag. Returns cleanup. */
export function watchDragEnd(end: () => void): () => void {
  if (!isWeb) return () => {};
  document.addEventListener("dragend", end, true);
  document.addEventListener("drop", end, false);
  return () => {
    document.removeEventListener("dragend", end, true);
    document.removeEventListener("drop", end, false);
  };
}

/** Same test as Paseo's own mac-user-agent check. */
function isMac(): boolean {
  if (typeof navigator === "undefined") return false;
  return (
    /Macintosh|Mac OS|iPhone|iPad|iPod/i.test(navigator.userAgent ?? "") ||
    /Mac|iPhone|iPad|iPod/i.test(navigator.platform ?? "")
  );
}

/**
 * Calls `onFind` on Cmd+F (macOS) or Ctrl+F while focus is inside `node`. Listens on the window
 * in the capture phase, ahead of Paseo's document-level Find for the chat pane. Returns cleanup.
 */
export function watchFindShortcut(node: unknown, onFind: () => void): () => void {
  if (!isWeb) return () => {};
  const mac = isMac();
  const onKey = (event: DomKeyEvent) => {
    if (!isFindShortcut(event, mac)) return;
    if (!(asNode(node)?.contains(event.target) ?? false)) return;
    event.preventDefault();
    event.stopPropagation();
    onFind();
  };
  window.addEventListener("keydown", onKey, true);
  return () => window.removeEventListener("keydown", onKey, true);
}
