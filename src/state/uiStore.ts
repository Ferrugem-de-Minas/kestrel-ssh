import { create } from "zustand";

export type VaultPage =
  | "hosts"
  | "keychain"
  | "tunnels"
  | "snippets"
  | "workspaces"
  | "knownHosts"
  | "logs"
  | "settings";

export type View = { kind: "vault"; page: VaultPage } | { kind: "files" } | { kind: "tab" };

/** Painel ao lado do terminal. */
export type TerminalPanel = "files" | "snippets" | "history" | "appearance";

/** O formulário aberto na gaveta da direita. Sem `id`, é um item novo. */
export type Editor =
  | { type: "host"; id?: string; group?: string | null }
  | { type: "group"; path?: string; parent?: string | null }
  | { type: "keyGenerate" }
  | { type: "keyImport" }
  | { type: "key"; id: string }
  | { type: "identity"; id?: string }
  | { type: "tunnel"; id?: string }
  | { type: "snippet"; id?: string };

interface Toast {
  id: number;
  text: string;
  tone: "info" | "error";
}

interface UiState {
  view: View;
  panel: TerminalPanel | null;
  editor: Editor | null;
  paletteOpen: boolean;
  toasts: Toast[];
  go: (page: VaultPage) => void;
  show: (view: View) => void;
  togglePanel: (p: TerminalPanel) => void;
  edit: (editor: Editor | null) => void;
  openPalette: (open: boolean) => void;
  notify: (text: string, tone?: Toast["tone"]) => void;
  dismiss: (id: number) => void;
}

let toastId = 0;

export const useUi = create<UiState>((set, get) => ({
  view: { kind: "vault", page: "hosts" },
  panel: null,
  editor: null,
  paletteOpen: false,
  toasts: [],
  go: (page) => set({ view: { kind: "vault", page }, editor: null }),
  show: (view) => set({ view, editor: null }),
  togglePanel: (p) => set({ panel: get().panel === p ? null : p }),
  edit: (editor) => set({ editor }),
  openPalette: (paletteOpen) => set({ paletteOpen }),
  notify: (text, tone = "info") => {
    const id = ++toastId;
    set({ toasts: [...get().toasts.slice(-2), { id, text, tone }] });
    // Erros ficam mais tempo na tela: costumam ser mais longos.
    setTimeout(() => get().dismiss(id), tone === "error" ? 8000 : 3500);
  },
  dismiss: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),
}));
