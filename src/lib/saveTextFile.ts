import { isTauri } from "./db";

export interface SaveTextFileOptions {
  defaultName: string;
  content: string;
  mimeType: string;
  filters: { name: string; extensions: string[] }[];
}

/** Desktop uses the native save dialog; the browser downloads the file. */
export async function saveTextFile({
  defaultName,
  content,
  mimeType,
  filters,
}: SaveTextFileOptions): Promise<boolean> {
  if (isTauri()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const path = await save({ defaultPath: defaultName, filters });
    if (!path) return false;
    await writeTextFile(path, content);
    return true;
  }

  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = defaultName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return true;
}
