import { create } from "zustand";
import type { PaneLayout, SessionTarget } from "../api/types";
import { useUi } from "./uiStore";

export type PaneStatus = "connecting" | "connected" | "closed" | "error";

/** Um terminal. Um ou mais painéis formam uma aba. */
export interface Pane {
  id: string;
  target: SessionTarget;
  title: string;
  status: PaneStatus;
  sessionId: string | null;
  error: string | null;
  /** Comando inicial, repetido ao reconectar ou duplicar. */
  command: string | null;
}

export interface Tab {
  id: string;
  /** Nome dado pelo usuário; sem ele, vale o do painel ativo. */
  name: string | null;
  panes: Pane[];
  activePaneId: string;
  layout: PaneLayout;
  /** O que se digita num painel vai para todos. */
  broadcast: boolean;
}

interface TabsState {
  tabs: Tab[];
  activeId: string | null;
  openTab: (panes: Pane[], extra?: Partial<Pick<Tab, "name" | "layout">>) => void;
  addPane: (tabId: string, pane: Pane, layout?: PaneLayout) => void;
  patchTab: (id: string, patch: Partial<Omit<Tab, "id" | "panes">>) => void;
  patchPane: (paneId: string, patch: Partial<Pane>) => void;
  removePane: (paneId: string) => void;
  activate: (id: string) => void;
  focusPane: (paneId: string) => void;
  moveTab: (from: number, to: number) => void;
  mergeTab: (fromId: string, intoId: string) => void;
  detachPane: (paneId: string) => void;
}

let counter = 0;
const newId = (prefix: string) => `${prefix}-${Date.now()}-${++counter}`;

export function newPane(target: SessionTarget, title: string, command: string | null = null): Pane {
  return { id: newId("pane"), target, title, command, status: "connecting", sessionId: null, error: null };
}

const newTab = (panes: Pane[]): Tab => ({
  id: newId("tab"),
  name: null,
  panes,
  activePaneId: panes[0].id,
  layout: "grid",
  broadcast: false,
});

/** Só metadados. O terminal em si vive no `terminalRegistry`. */
export const useTabs = create<TabsState>((set, get) => {
  const update = (id: string, fn: (t: Tab) => Tab) =>
    set({ tabs: get().tabs.map((t) => (t.id === id ? fn(t) : t)) });
  const tabOf = (paneId: string) => get().tabs.find((t) => t.panes.some((p) => p.id === paneId));

  return {
    tabs: [],
    activeId: null,
    openTab: (panes, extra) => {
      const tab = { ...newTab(panes), ...extra };
      set({ tabs: [...get().tabs, tab], activeId: tab.id });
      useUi.getState().show({ kind: "tab" });
    },
    addPane: (tabId, pane, layout) =>
      update(tabId, (t) => ({
        ...t,
        panes: [...t.panes, pane],
        activePaneId: pane.id,
        layout: layout ?? (t.layout === "focus" ? "grid" : t.layout),
      })),
    patchTab: (id, patch) => update(id, (t) => ({ ...t, ...patch })),
    patchPane: (paneId, patch) => {
      const tab = tabOf(paneId);
      if (tab) update(tab.id, (t) => ({ ...t, panes: t.panes.map((p) => (p.id === paneId ? { ...p, ...patch } : p)) }));
    },
    removePane: (paneId) => {
      const tab = tabOf(paneId);
      if (!tab) return;
      const panes = tab.panes.filter((p) => p.id !== paneId);
      if (panes.length > 0) {
        update(tab.id, (t) => ({
          ...t,
          panes,
          activePaneId: t.activePaneId === paneId ? panes[panes.length - 1].id : t.activePaneId,
          broadcast: t.broadcast && panes.length > 1,
        }));
        return;
      }
      const { tabs, activeId } = get();
      const idx = tabs.indexOf(tab);
      const next = tabs.filter((t) => t !== tab);
      const nextActive = activeId === tab.id ? (next[Math.min(idx, next.length - 1)]?.id ?? null) : activeId;
      set({ tabs: next, activeId: nextActive });
      if (!nextActive && useUi.getState().view.kind === "tab") useUi.getState().go("hosts");
    },
    activate: (id) => {
      set({ activeId: id });
      useUi.getState().show({ kind: "tab" });
    },
    focusPane: (paneId) => {
      const tab = tabOf(paneId);
      if (tab && tab.activePaneId !== paneId) update(tab.id, (t) => ({ ...t, activePaneId: paneId }));
    },
    moveTab: (from, to) => {
      const tabs = [...get().tabs];
      const [t] = tabs.splice(from, 1);
      tabs.splice(to, 0, t);
      set({ tabs });
    },
    mergeTab: (fromId, intoId) => {
      const from = get().tabs.find((t) => t.id === fromId);
      if (!from || fromId === intoId) return;
      const tabs = get().tabs.filter((t) => t.id !== fromId);
      set({
        activeId: intoId,
        tabs: tabs.map((t) =>
          t.id === intoId
            ? { ...t, panes: [...t.panes, ...from.panes], layout: t.layout === "focus" ? "grid" : t.layout }
            : t,
        ),
      });
    },
    detachPane: (paneId) => {
      const tab = tabOf(paneId);
      const pane = tab?.panes.find((p) => p.id === paneId);
      if (!tab || !pane || tab.panes.length < 2) return;
      get().removePane(paneId);
      get().openTab([pane]);
    },
  };
});

export const tabTitle = (t: Tab) => {
  const active = t.panes.find((p) => p.id === t.activePaneId) ?? t.panes[0];
  return t.name ?? active.title;
};

export const useActiveTab = () => useTabs((s) => s.tabs.find((t) => t.id === s.activeId) ?? null);

export const useActivePane = () =>
  useTabs((s) => {
    const t = s.tabs.find((x) => x.id === s.activeId);
    return t?.panes.find((p) => p.id === t.activePaneId) ?? null;
  });

export const paneHostId = (p: Pane | null | undefined) => (p?.target.type === "host" ? p.target.hostId : null);

export function findPane(paneId: string) {
  for (const tab of useTabs.getState().tabs) {
    const pane = tab.panes.find((p) => p.id === paneId);
    if (pane) return { tab, pane };
  }
  return null;
}
