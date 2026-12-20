import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface HistoryItem {
  command: string;
  hostId: string | null;
  at: number;
}

interface HistoryState {
  items: HistoryItem[];
  add: (command: string, hostId: string | null) => void;
  clear: () => void;
}

const MAX = 1000;

/** Comandos digitados nos terminais, do mais novo para o mais antigo, sem repetição. */
export const useHistory = create<HistoryState>()(
  persist(
    (set, get) => ({
      items: [],
      add: (command, hostId) => {
        const others = get().items.filter((i) => i.command !== command || i.hostId !== hostId);
        set({ items: [{ command, hostId, at: Date.now() }, ...others].slice(0, MAX) });
      },
      clear: () => set({ items: [] }),
    }),
    { name: "kestrel-history" },
  ),
);
