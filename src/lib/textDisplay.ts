/** Display helpers that normalize nullable text without changing its content. */
export function displayText(text: string | null | undefined): string {
  return text ?? "";
}
