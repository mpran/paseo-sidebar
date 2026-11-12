import { createContext, useContext, useEffect, useState } from "react";
import { AppState } from "react-native";
import { msToNextMinute } from "../shared/views";

/**
 * The time, updated on each whole minute and when the app comes back to the foreground.
 * Relative times and "Today" need nothing finer.
 */
export function useMinuteClock(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      timer = setTimeout(() => {
        setNow(Date.now());
        schedule();
      }, msToNextMinute(Date.now()));
    };
    schedule();
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      if (timer) clearTimeout(timer);
      setNow(Date.now());
      schedule();
    });
    return () => {
      if (timer) clearTimeout(timer);
      subscription.remove();
    };
  }, []);
  return now;
}

/** Rows read the minute clock through context, so a tick re-renders only their time labels. */
export const ClockContext = createContext(0);

export function useNow(): number {
  return useContext(ClockContext);
}
