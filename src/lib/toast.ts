const ERROR_TOAST_PATTERN = /失败|错误|无法|不正确|超时|无效|\berror\b|\bfailed\b|invalid|timeout/i;

/** Heuristic tone for toasts produced by store actions and plugin errors. */
export function isErrorToast(message: string): boolean {
  return ERROR_TOAST_PATTERN.test(message);
}

/** Give error messages longer to read than routine confirmations. */
export function toastDurationMs(message: string): number {
  return isErrorToast(message) ? 8000 : 4000;
}
