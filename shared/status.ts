/** Paseo's workspace statuses. `waiting` (0.21+): no turn running, but background work or other agents are. */
export const INDICATORS = ["needs_input", "failed", "running", "waiting", "attention", "done"] as const;

export type Indicator = (typeof INDICATORS)[number];

/** A status this version doesn't know reads as running, so nothing offers to archive it. */
export function knownIndicator(value: string): Indicator {
  return INDICATORS.find((indicator) => indicator === value) ?? "running";
}

/** Has work in progress: archiving would kill it. */
export function isWorking(indicator: Indicator): boolean {
  return indicator === "running" || indicator === "waiting";
}

/**
 * Paseo's native status-dot band (statusDot* in the app theme). Plugins don't receive it, so it
 * is hard-coded here; switch to theme tokens if a later release exposes them.
 */
export const NATIVE_DOTS = {
  dark: { running: "#5caaf6", warning: "#db932e", danger: "#f7796d", success: "#35c264" },
  light: { running: "#268ae0", warning: "#b37824", danger: "#f12e2f", success: "#299f51" },
} as const;

const RANK: Record<Indicator, number> = {
  needs_input: 5,
  attention: 4,
  failed: 3,
  running: 2,
  waiting: 1,
  done: 0,
};

/** The more urgent of two indicators for an aggregate dot; done never shows. */
export function worstIndicator(left: Indicator | null, right: Indicator | null): Indicator | null {
  const a = left !== null && RANK[left] > 0 ? left : null;
  const b = right !== null && RANK[right] > 0 ? right : null;
  if (a === null) return b;
  if (b === null) return a;
  return RANK[a] >= RANK[b] ? a : b;
}

export function isLightSurface(color: string): boolean {
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(color.trim());
  if (!match) return false;
  const hex = match[1] as string;
  const full = hex.length === 3 ? [...hex].map((digit) => digit + digit).join("") : hex;
  const channel = (offset: number) => {
    const value = parseInt(full.slice(offset, offset + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance > 0.5;
}

export interface DotStyle {
  color: string;
  /** Thin spinning ring around the dot. */
  ring: boolean;
  /** `dashed`: a still dashed ring in place of the dot. */
  glyph: "alert" | "dashed" | null;
  opacity: number;
}

export function dotStyle(
  indicator: Indicator,
  colors: { foregroundMuted: string; surface0: string },
): DotStyle {
  const band = isLightSurface(colors.surface0) ? NATIVE_DOTS.light : NATIVE_DOTS.dark;
  switch (indicator) {
    case "running":
      return { color: band.running, ring: true, glyph: null, opacity: 1 };
    case "waiting":
      return { color: band.running, ring: false, glyph: "dashed", opacity: 1 };
    case "needs_input":
      return { color: band.warning, ring: false, glyph: "alert", opacity: 1 };
    case "attention":
      return { color: band.success, ring: false, glyph: null, opacity: 1 };
    case "failed":
      return { color: band.danger, ring: false, glyph: null, opacity: 1 };
    case "done":
      return { color: colors.foregroundMuted, ring: false, glyph: null, opacity: 0.45 };
  }
}
