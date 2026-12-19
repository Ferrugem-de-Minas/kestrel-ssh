import { create } from "zustand";

export type TabStatus = "connecting" | "connected" | "closed" | "error";

export interface Tab {
  id: string;
  hostId: string;
  title: string;
  status: TabStatus;
  sessionId: string | null;
  error: string | null;
}

interface TabsState {
  tabs: Tab[];
  activeId: string | null;
  add: (hostId: string, title: string) => string;
  patch: (id: string, patch: Partial<Tab>) => void;
  close: (id: string) => void;
  activate: (id: string) => void;
  move: (from: number, to: number) => void;
}

let counter = 0;

/** Estado das abas: só metadados. O terminal em si vive no `terminalRegistry`. */
export const useTabs = create<TabsState>((set, get) => ({
  tabs: [],
  activeId: null,
  add: (hostId, title) => {
    const id = `tab-${Date.now()}-${++counter}`;
    // Numera abas repetidas do mesmo host: "web", "web (2)".
    const same = get().tabs.filter((t) => t.hostId === hostId).length;
    const tab: Tab = {
      id,
      hostId,
      title: same ? `${title} (${same + 1})` : title,
      status: "connecting",
      sessionId: null,
      error: null,
    };
    set({ tabs: [...get().tabs, tab], activeId: id });
    return id;
  },
  patch: (id, patch) => set({ tabs: get().tabs.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
  close: (id) => {
    const { tabs, activeId } = get();
    const idx = tabs.findIndex((t) => t.id === id);
    const next = tabs.filter((t) => t.id !== id);
    let nextActive = activeId;
    if (activeId === id) nextActive = next[Math.min(idx, next.length - 1)]?.id ?? null;
    set({ tabs: next, activeId: nextActive });
  },
  activate: (id) => set({ activeId: id }),
  move: (from, to) => {
    const tabs = [...get().tabs];
    const [t] = tabs.splice(from, 1);
    tabs.splice(to, 0, t);
    set({ tabs });
  },
}));

export const useActiveTab = () => useTabs((s) => s.tabs.find((t) => t.id === s.activeId) ?? null);
