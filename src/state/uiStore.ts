import { create } from "zustand";

export type SidePanel = "sftp" | "snippets" | "knownHosts" | null;

interface UiState {
  panel: SidePanel;
  editingHostId: string | "new" | null;
  toast: { text: string; tone: "info" | "error" } | null;
  togglePanel: (p: Exclude<SidePanel, null>) => void;
  editHost: (id: string | "new" | null) => void;
  notify: (text: string, tone?: "info" | "error") => void;
}

let toastTimer: ReturnType<typeof setTimeout> | undefined;

export const useUi = create<UiState>((set, get) => ({
  panel: null,
  editingHostId: null,
  toast: null,
  togglePanel: (p) => set({ panel: get().panel === p ? null : p }),
  editHost: (id) => set({ editingHostId: id }),
  notify: (text, tone = "info") => {
    clearTimeout(toastTimer);
    set({ toast: { text, tone } });
    toastTimer = setTimeout(() => set({ toast: null }), 4000);
  },
}));
