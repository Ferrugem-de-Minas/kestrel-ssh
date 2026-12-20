import { Channel } from "@tauri-apps/api/core";
import { call } from "./gateway";
import type { Endpoint, FileEntry, TransferProgress, TransferSummary } from "./types";

export const filesApi = {
  home: (endpoint: Endpoint) => call<string>("fs_home", { endpoint }),
  list: (endpoint: Endpoint, path: string) => call<FileEntry[]>("fs_list", { endpoint, path }),
  mkdir: (endpoint: Endpoint, path: string) => call<void>("fs_mkdir", { endpoint, path }),
  rename: (endpoint: Endpoint, from: string, to: string) => call<void>("fs_rename", { endpoint, from, to }),
  remove: (endpoint: Endpoint, path: string) => call<void>("fs_remove", { endpoint, path }),
  chmod: (endpoint: Endpoint, path: string, mode: number) => call<void>("fs_chmod", { endpoint, path, mode }),
  readText: (endpoint: Endpoint, path: string) => call<string>("fs_read_text", { endpoint, path }),
  writeText: (endpoint: Endpoint, path: string, text: string) => call<void>("fs_write_text", { endpoint, path, text }),
  transfer: (
    id: string,
    from: Endpoint,
    paths: string[],
    to: Endpoint,
    destDir: string,
    onProgress: (p: TransferProgress) => void,
  ) => {
    const channel = new Channel<TransferProgress>();
    channel.onmessage = onProgress;
    return call<TransferSummary>("transfer_start", { id, from, paths, to, destDir, onProgress: channel });
  },
  cancel: (id: string) => call<void>("transfer_cancel", { id }),
};
