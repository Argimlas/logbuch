// The only file that knows Tauri. Server mode would get a second one like it.

import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import type { Core, CoreError } from "./core";

async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (error) {
    // Errors of the core are objects, those of Tauri itself are strings.
    throw typeof error == "object" ? error : ({ code: "other", detail: String(error) } satisfies CoreError);
  }
}

export const core: Core = {
  openFolder: () => call("open_folder"),
  listFolder: (path) => call("list_folder", { path }),
  readFile: (path) => call("read_file", { path }),
  readImage: (path) => call("read_image", { path }),
  imageVersion: (path) => call("image_version", { path }),
  writeFile: (path, file) => call("write_file", { path, ...file }),
  deleteFile: (path, version) => call("delete_file", { path, version }),
  watchFolders: (folders) => call("watch_folders", { folders }),
  onFoldersChanged: (changed) => listen<string[]>("folders-changed", ({ payload }) => changed(payload)),
};

/** Opens a web or mail link in the program the system has for it. */
export const openUrl = (url: string) => call<void>("open_url", { url });

/** The window only closes if `mayClose` returns true. */
export function onClose(mayClose: () => Promise<boolean>) {
  return getCurrentWindow().onCloseRequested(async (event) => {
    if (!(await mayClose())) event.preventDefault();
  });
}
