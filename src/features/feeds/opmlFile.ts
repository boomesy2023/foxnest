import { isTauri } from "../../lib/db";

export interface OpmlFile {
  name: string;
  text: string;
}

const OPML_FILTERS = [{ name: "OPML", extensions: ["opml", "xml"] }];

/**
 * Ask the user to pick an OPML file and return its text.
 * Desktop uses the native file dialog; the browser falls back to an input.
 * Returns null when the user cancels or the file cannot be read.
 */
export async function pickOpmlFile(): Promise<OpmlFile | null> {
  if (isTauri()) {
    const [{ open }, { readTextFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const path = await open({ multiple: false, filters: OPML_FILTERS });
    if (typeof path !== "string") return null;
    const text = await readTextFile(path);
    return { name: path.split(/[\\/]/).pop() || "import.opml", text };
  }

  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".opml,.xml,text/xml,application/xml";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) {
        resolve(null);
        return;
      }
      file
        .text()
        .then((text) => resolve({ name: file.name, text }))
        .catch(() => resolve(null));
    };
    input.oncancel = () => resolve(null);
    input.click();
  });
}

/**
 * Let the user choose where to save an OPML file and write it there.
 * Desktop uses the native save dialog; the browser downloads the file.
 * Returns false when the user cancels.
 */
export async function saveOpmlFile(defaultName: string, content: string): Promise<boolean> {
  if (isTauri()) {
    const [{ save }, { writeTextFile }] = await Promise.all([
      import("@tauri-apps/plugin-dialog"),
      import("@tauri-apps/plugin-fs"),
    ]);
    const path = await save({ defaultPath: defaultName, filters: OPML_FILTERS });
    if (!path) return false;
    await writeTextFile(path, content);
    return true;
  }

  const blob = new Blob([content], { type: "application/xml;charset=utf-8" });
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
