import { describe, expect, it } from "vitest";
import { buildFeedbackIssueUrl, detectFeedbackPlatform } from "./feedback";

const UA = {
  android: "Mozilla/5.0 (Linux; Android 13) AppleWebKit/537.36 Chrome/120 Mobile Safari/537.36",
  ios: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148",
  windows: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
  macos: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Safari/605.1.15",
  linux: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/120 Safari/537.36",
  web: "Mozilla/5.0 (compatible) SomeBrowser/1.0",
};

describe("detectFeedbackPlatform", () => {
  it("识别主流平台", () => {
    expect(detectFeedbackPlatform(UA.android)).toBe("Android");
    expect(detectFeedbackPlatform(UA.ios)).toBe("iOS");
    expect(detectFeedbackPlatform(UA.windows)).toBe("Windows");
    expect(detectFeedbackPlatform(UA.macos)).toBe("macOS");
    expect(detectFeedbackPlatform(UA.linux)).toBe("Linux");
  });

  it("未知 UA 回退到 Web，且 Android 不被 macOS 的 Linux 字样误判", () => {
    expect(detectFeedbackPlatform(UA.web)).toBe("Web");
    expect(detectFeedbackPlatform(UA.android)).toBe("Android");
  });
});

describe("buildFeedbackIssueUrl", () => {
  const url = buildFeedbackIssueUrl({ userAgent: UA.macos, version: "9.9.9" });
  const parsed = new URL(url);

  it("指向仓库的新建 Issue 页", () => {
    expect(parsed.origin + parsed.pathname).toBe(
      "https://github.com/boomesy2023/foxnest/issues/new",
    );
  });

  it("预填标题、模板与平台/版本信息", () => {
    expect(parsed.searchParams.get("template")).toBe("feedback.md");
    expect(parsed.searchParams.get("title")).toBe("[反馈] ");
    const body = parsed.searchParams.get("body") ?? "";
    expect(body).toContain("平台：macOS");
    expect(body).toContain("版本：v9.9.9");
    expect(body).toContain("复现步骤");
    expect(body).toContain("期望的结果");
  });

  it("正文含引导占位但不含用户隐私内容", () => {
    const body = parsed.searchParams.get("body") ?? "";
    expect(body).toContain("请在这里描述");
    expect(body).not.toContain("password");
  });
});
