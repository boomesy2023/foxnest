import { beforeEach, describe, expect, it, vi } from "vitest";

const getSetting = vi.fn();
const setSetting = vi.fn();

vi.mock("../../lib/cloudClient", () => ({
  cloud: { database: { from: vi.fn() } },
  CLOUD_ENDPOINT: "https://example.test",
  CLOUD_PUBLISHABLE_KEY: "wbpk_test",
}));

vi.mock("./settingsRepo", () => ({
  getSetting: (...args: unknown[]) => getSetting(...args),
  setSetting: (...args: unknown[]) => setSetting(...args),
}));

import {
  buildRow,
  generateId,
  localDateString,
  sendDailyHeartbeat,
  shouldSendHeartbeat,
  type HeartbeatRow,
} from "./usageHeartbeat";

describe("localDateString", () => {
  it("uses local calendar date, not UTC", () => {
    expect(localDateString(new Date(2026, 11, 17, 0, 30))).toBe("2026-12-17");
  });
  it("zero-pads month and day", () => {
    expect(localDateString(new Date(2026, 0, 5, 12, 0))).toBe("2026-01-05");
  });
});

describe("shouldSendHeartbeat", () => {
  it("sends when never sent before", () => {
    expect(shouldSendHeartbeat(null, "2026-12-17")).toBe(true);
  });
  it("skips the same local day", () => {
    expect(shouldSendHeartbeat("2026-12-17", "2026-12-17")).toBe(false);
  });
  it("sends again on a new day", () => {
    expect(shouldSendHeartbeat("2026-12-16", "2026-12-17")).toBe(true);
  });
});

describe("generateId", () => {
  it("returns a valid UUID v4 shape", () => {
    expect(generateId()).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i,
    );
  });
  it("returns different ids on successive calls", () => {
    expect(generateId()).not.toBe(generateId());
  });
});

describe("buildRow", () => {
  it("contains only device_id/day/app_version/platform", () => {
    const row = buildRow("abc-id", "2026-12-17", "Mozilla/5.0 (Android)");
    expect(Object.keys(row).sort()).toEqual(["app_version", "day", "device_id", "platform"]);
    expect(row.platform).toBe("Android");
    expect(row.day).toBe("2026-12-17");
  });
});

describe("sendDailyHeartbeat", () => {
  const now = new Date(2026, 11, 17, 10, 0);

  beforeEach(() => {
    getSetting.mockReset();
    setSetting.mockReset();
    getSetting.mockImplementation((key: string) => {
      if (key === "usageStatsId") return Promise.resolve("fixed-id");
      if (key === "usageStatsLastDate") return Promise.resolve(null);
      if (key === "usageStatsEnabled") return Promise.resolve(null);
      return Promise.resolve(null);
    });
  });

  it("inserts an anonymous row and records the day on success", async () => {
    const insert = vi.fn().mockResolvedValue({ error: null });
    await sendDailyHeartbeat(now, insert);
    expect(insert).toHaveBeenCalledTimes(1);
    const row = insert.mock.calls[0][0] as HeartbeatRow;
    expect(row.device_id).toBe("fixed-id");
    expect(row.day).toBe("2026-12-17");
    expect(setSetting).toHaveBeenCalledWith("usageStatsLastDate", "2026-12-17");
  });

  it("does not send twice on the same day", async () => {
    getSetting.mockImplementation((key: string) => {
      if (key === "usageStatsId") return Promise.resolve("fixed-id");
      if (key === "usageStatsLastDate") return Promise.resolve("2026-12-17");
      return Promise.resolve(null);
    });
    const insert = vi.fn().mockResolvedValue({ error: null });
    await sendDailyHeartbeat(now, insert);
    expect(insert).not.toHaveBeenCalled();
  });

  it("respects the disabled flag", async () => {
    getSetting.mockImplementation((key: string) => {
      if (key === "usageStatsEnabled") return Promise.resolve("false");
      return Promise.resolve(null);
    });
    const insert = vi.fn().mockResolvedValue({ error: null });
    await sendDailyHeartbeat(now, insert);
    expect(insert).not.toHaveBeenCalled();
  });

  it("treats a duplicate (23505) as success", async () => {
    const insert = vi.fn().mockResolvedValue({ error: { code: "23505" } });
    await sendDailyHeartbeat(now, insert);
    expect(setSetting).toHaveBeenCalledWith("usageStatsLastDate", "2026-12-17");
  });

  it("does not record the day when the insert fails", async () => {
    const insert = vi.fn().mockResolvedValue({ error: { code: "42501" } });
    await expect(sendDailyHeartbeat(now, insert)).resolves.toBeUndefined();
    expect(setSetting).not.toHaveBeenCalledWith("usageStatsLastDate", expect.anything());
  });

  it("swallows a thrown insert error", async () => {
    const insert = vi.fn().mockRejectedValue(new Error("offline"));
    await expect(sendDailyHeartbeat(now, insert)).resolves.toBeUndefined();
    expect(setSetting).not.toHaveBeenCalledWith("usageStatsLastDate", expect.anything());
  });
});
