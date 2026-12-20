import { call } from "./gateway";
import type { ImportCandidate, ImportFormat, LogEntry, WorkspaceTemplate } from "./types";

export const logsApi = {
  list: () => call<LogEntry[]>("logs_list"),
  bookmark: (id: string, on: boolean) => call<void>("log_bookmark", { id, on }),
  remove: (id: string) => call<void>("log_delete", { id }),
  clear: () => call<void>("logs_clear"),
  /** Em base64, como os bytes de uma sessão viva. */
  recording: (id: string) => call<string>("log_recording", { id }),
};

export const workspacesApi = {
  list: () => call<WorkspaceTemplate[]>("workspaces_list"),
  save: (workspace: WorkspaceTemplate) => call<WorkspaceTemplate>("workspace_save", { workspace }),
  remove: (id: string) => call<void>("workspace_delete", { id }),
};

export interface Restored {
  hosts: number;
  keys: number;
  snippets: number;
  tunnels: number;
  settings: unknown;
}

export const backupApi = {
  export: (path: string, password: string, settings: unknown) =>
    call<void>("backup_export", { path, password, settings }),
  import: (path: string, password: string) => call<Restored>("backup_import", { path, password }),
};

export const importApi = {
  preview: (format: ImportFormat, path: string) => call<ImportCandidate[]>("import_preview", { format, path }),
  commit: (candidates: ImportCandidate[]) => call<number>("import_commit", { candidates }),
};
