import { describe, expect, it } from "vitest";
import { describeUpdateError, isNoDesktopUpdateError } from "./updater";

describe("desktop update error classification", () => {
  it("treats HTTP 404 as no update available", () => {
    const error = new Error("HTTP status client error (404 Not Found) for url (...)");
    expect(isNoDesktopUpdateError(error)).toBe(true);
    expect(describeUpdateError(error)).toBe("当前已是最新版本");
  });

  it("treats the updater plugin's ReleaseNotFound as no update available", () => {
    const error = new Error("Could not fetch a valid release JSON from the remote");
    expect(isNoDesktopUpdateError(error)).toBe(true);
    expect(describeUpdateError(error)).toBe("当前已是最新版本");
  });

  it("still reports real network failures as network errors", () => {
    const error = new Error("error sending request for url (https://github.com/...)");
    expect(isNoDesktopUpdateError(error)).toBe(false);
    expect(describeUpdateError(error)).toBe("检查更新失败，请检查网络后重试");
  });

  it("reports signature failures distinctly", () => {
    const error = new Error("update package signature verification failed");
    expect(describeUpdateError(error)).toBe("更新包签名校验失败，请稍后重试");
  });
});
