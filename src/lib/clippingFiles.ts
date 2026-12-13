import { invoke } from "@tauri-apps/api/core";
import { isTauri } from "./db";

/** Remove a locally stored clipping attachment (PDF, HTML, screenshot). */
export async function deleteClippingFile(path: string): Promise<void> {
  if (!isTauri()) return;
  await invoke("delete_clipping_file", { path });
}
