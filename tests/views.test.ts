import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  isToday,
  lastActivity,
  localDayStart,
  msToNextMinute,
  relativeTime,
} from "../shared/views";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

/** Node rereads TZ whenever it changes, so local-time code sees the zone. */
function inZone(zone: string) {
  beforeAll(() => {
    vi.stubEnv("TZ", zone);
  });
  afterAll(() => {
    vi.unstubAllEnvs();
  });
}

const times = (
  statusEnteredAt: number | null,
  lastPromptAt: number | null,
  createdAt: number | null = null,
) => ({ statusEnteredAt, lastPromptAt, createdAt });

describe("lastActivity", () => {
  it("is the later of the last prompt and the last status change", () => {
    expect(lastActivity(times(100, 200))).toBe(200);
    expect(lastActivity(times(300, 200))).toBe(300);
  });

  it("uses whichever one is set", () => {
    expect(lastActivity(times(null, 200))).toBe(200);
    expect(lastActivity(times(300, null))).toBe(300);
  });

  it("falls back to the creation time, then null", () => {
    expect(lastActivity(times(null, null, 50))).toBe(50);
    expect(lastActivity(times(null, null, null))).toBeNull();
  });
});

describe("localDayStart in New York", () => {
  inZone("America/New_York");

  it("is local midnight, not UTC midnight", () => {
    const now = Date.UTC(2026, 10, 12, 3, 0); // Nov 11, 22:00 EST
    expect(localDayStart(now)).toBe(Date.UTC(2026, 10, 11, 5, 0));
  });

  it("steps back whole calendar days across the spring DST change", () => {
    const now = Date.UTC(2026, 2, 8, 19, 0); // Mar 8, 15:00 EDT; the day had 23 hours
    expect(localDayStart(now)).toBe(Date.UTC(2026, 2, 8, 5, 0));
    expect(localDayStart(now, -1)).toBe(Date.UTC(2026, 2, 7, 5, 0));
  });

  it("steps back whole calendar days across the autumn DST change", () => {
    const now = Date.UTC(2026, 10, 2, 15, 0); // Nov 2, 10:00 EST; Nov 1 had 25 hours
    expect(localDayStart(now)).toBe(Date.UTC(2026, 10, 2, 5, 0));
    expect(localDayStart(now, -1)).toBe(Date.UTC(2026, 10, 1, 4, 0));
    expect(localDayStart(now, -6)).toBe(Date.UTC(2026, 9, 27, 4, 0));
  });
});

describe("localDayStart in Tokyo", () => {
  inZone("Asia/Tokyo");

  it("is local midnight ahead of UTC", () => {
    const now = Date.UTC(2026, 10, 11, 16, 0); // Nov 12, 01:00 JST
    expect(localDayStart(now)).toBe(Date.UTC(2026, 10, 11, 15, 0));
  });
});

describe("isToday", () => {
  const midnight = Date.UTC(2026, 10, 12, 0, 0);

  it("counts activity at or after midnight", () => {
    expect(isToday({ indicator: "done", ...times(midnight, null) }, midnight)).toBe(true);
    expect(isToday({ indicator: "done", ...times(midnight - 1, null) }, midnight)).toBe(false);
  });

  it("counts a prompt today even if the status changed earlier", () => {
    expect(isToday({ indicator: "done", ...times(midnight - HOUR, midnight + HOUR) }, midnight)).toBe(
      true,
    );
  });

  it("always counts a running workspace", () => {
    expect(isToday({ indicator: "running", ...times(midnight - 3 * DAY, null) }, midnight)).toBe(
      true,
    );
    expect(isToday({ indicator: "running", ...times(null, null) }, midnight)).toBe(true);
    expect(isToday({ indicator: "waiting", ...times(null, null) }, midnight)).toBe(true);
  });

  it("doesn't count a workspace without any time", () => {
    expect(isToday({ indicator: "attention", ...times(null, null) }, midnight)).toBe(false);
  });
});

describe("relativeTime", () => {
  const now = Date.UTC(2026, 10, 12, 12, 0);

  it("says now under a minute, and for times in the future", () => {
    expect(relativeTime(now - 59_999, now)).toBe("now");
    expect(relativeTime(now + 5 * MIN, now)).toBe("now");
  });

  it("counts whole minutes, hours and days", () => {
    expect(relativeTime(now - MIN, now)).toBe("1m");
    expect(relativeTime(now - 59 * MIN - 59_000, now)).toBe("59m");
    expect(relativeTime(now - HOUR, now)).toBe("1h");
    expect(relativeTime(now - 23 * HOUR - 59 * MIN, now)).toBe("23h");
    expect(relativeTime(now - DAY, now)).toBe("1d");
    expect(relativeTime(now - 7 * DAY + MIN, now)).toBe("6d");
  });

  describe("from a week on", () => {
    inZone("UTC");

    it("shows the date", () => {
      expect(relativeTime(now - 7 * DAY, now)).toBe("Nov 5");
      expect(relativeTime(Date.UTC(2026, 0, 31, 9, 0), now)).toBe("Jan 31");
    });
  });
});

describe("msToNextMinute", () => {
  it("waits for the next whole minute", () => {
    expect(msToNextMinute(Date.UTC(2026, 10, 12, 12, 0, 15))).toBe(45_000);
    expect(msToNextMinute(Date.UTC(2026, 10, 12, 12, 0, 59, 999))).toBe(1);
  });

  it("waits a full minute on the boundary", () => {
    expect(msToNextMinute(Date.UTC(2026, 10, 12, 12, 1))).toBe(MIN);
  });
});
