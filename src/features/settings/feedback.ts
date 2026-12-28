import { version as appVersion } from "../../../package.json";
import { openExternalUrl } from "../../lib/db";
import { t } from "../../i18n";

const FEEDBACK_ISSUE_URL = "https://github.com/boomesy2023/foxnest/issues/new";

/** Best-effort platform label for the feedback draft. Does not affect app behavior. */
export function detectFeedbackPlatform(userAgent: string): string {
  if (/Android/i.test(userAgent)) return "Android";
  if (/iPhone|iPad|iPod/i.test(userAgent)) return "iOS";
  if (/Windows|Win32/i.test(userAgent)) return "Windows";
  if (/Macintosh|Mac OS X/i.test(userAgent)) return "macOS";
  if (/Linux/i.test(userAgent)) return "Linux";
  return "Web";
}

function buildFeedbackBody(platform: string, version: string): string {
  return [
    t("## 环境"),
    t("- 平台：{v0}", { v0: platform }),
    t("- 版本：v{v0}", { v0: version }),
    "",
    t("## 遇到了什么 / 建议是什么"),
    "",
    t("（请在这里描述）"),
    "",
    t("## 复现步骤（问题反馈请填写）"),
    "",
    "1. ",
    "2. ",
    "",
    t("## 期望的结果"),
    "",
    "",
  ].join("\n");
}

/**
 * Build the pre-filled GitHub "new issue" URL. Keeping this pure makes it
 * testable without opening a browser or depending on the current page.
 */
export function buildFeedbackIssueUrl(opts: {
  userAgent: string;
  version: string;
}): string {
  const params = new URLSearchParams({
    template: "feedback.md",
    title: t("[反馈] "),
    body: buildFeedbackBody(
      detectFeedbackPlatform(opts.userAgent),
      opts.version,
    ),
  });
  return `${FEEDBACK_ISSUE_URL}?${params.toString()}`;
}

/** Open a pre-filled issue in the system browser (or a new tab on Web). */
export function openFeedbackIssue(): Promise<void> {
  const url = buildFeedbackIssueUrl({
    userAgent: navigator.userAgent,
    version: appVersion,
  });
  return openExternalUrl(url);
}
