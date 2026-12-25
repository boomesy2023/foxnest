import { describe, expect, it } from "vitest";
import { isErrorToast, toastDurationMs } from "./toast";

describe("toast duration and tone", () => {
  it("keeps routine confirmations at 4 seconds", () => {
    expect(isErrorToast("订阅源已添加")).toBe(false);
    expect(toastDurationMs("订阅源已添加")).toBe(4000);
  });

  it("gives Chinese and English errors 8 seconds", () => {
    for (const message of [
      "3 个源更新失败：请求超时",
      "更新包签名校验失败，请稍后重试",
      "备份文件无效：这不是 Foxnest 备份文件",
      "口令不正确",
      "invalid request URL",
    ]) {
      expect(isErrorToast(message)).toBe(true);
      expect(toastDurationMs(message)).toBe(8000);
    }
  });
});
