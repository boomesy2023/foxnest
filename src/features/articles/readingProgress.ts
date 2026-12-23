/** Reading progress counts as "in progress" once the reader has scrolled a
 * little and until they reach the end (which resets progress to 0). */
export function isReadingInProgress(progress: number): boolean {
  return progress > 0.05 && progress < 0.98;
}
