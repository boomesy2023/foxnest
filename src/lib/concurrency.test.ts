import { describe, expect, it } from "vitest";
import { mapWithConcurrency } from "./concurrency";

describe("mapWithConcurrency", () => {
  it("preserves input order even when jobs finish out of order", async () => {
    const delays = [40, 5, 25, 1];
    const result = await mapWithConcurrency(delays, 4, async (ms, index) => {
      await new Promise((resolve) => setTimeout(resolve, ms));
      return `job-${index}`;
    });
    expect(result).toEqual(["job-0", "job-1", "job-2", "job-3"]);
  });

  it("never exceeds the configured concurrency limit", async () => {
    let active = 0;
    let peak = 0;
    const result = await mapWithConcurrency([1, 2, 3, 4, 5, 6, 7], 3, async (_item, index) => {
      active += 1;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setTimeout(resolve, 8));
      active -= 1;
      return index * 2;
    });
    expect(peak).toBe(3);
    expect(result).toEqual([0, 2, 4, 6, 8, 10, 12]);
  });

  it("handles empty input and propagates worker errors", async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
    await expect(
      mapWithConcurrency([1], 4, async () => { throw new Error("boom"); }),
    ).rejects.toThrow("boom");
  });
});
