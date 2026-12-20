import { useEffect } from "react";
import { matchShortcut, matchTabNumber, type ShortcutId } from "../../lib/shortcuts";
import { closePane, duplicatePane, openLocal } from "../../services/connectFlow";
import { defaults, useSettings } from "../../state/settingsStore";
import { useTabs } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";
import { openTerminalSearch } from "../terminal/TerminalSearch";

function zoom(delta: number) {
  const { fontSize, set } = useSettings.getState();
  set({ fontSize: Math.min(32, Math.max(8, fontSize + delta)) });
}

function cycleTab(step: number) {
  const { tabs, activeId, activate } = useTabs.getState();
  if (!tabs.length) return;
  const i = tabs.findIndex((t) => t.id === activeId);
  activate(tabs[(i + step + tabs.length) % tabs.length].id);
}

function run(id: ShortcutId) {
  const ui = useUi.getState();
  const { tabs, activeId, patchTab } = useTabs.getState();
  const tab = ui.view.kind === "tab" ? tabs.find((t) => t.id === activeId) : undefined;
  switch (id) {
    case "palette":
      return ui.openPalette(!ui.paletteOpen);
    case "hosts":
      return ui.go("hosts");
    case "newLocal":
      return void openLocal();
    case "nextTab":
      return cycleTab(1);
    case "previousTab":
      return cycleTab(-1);
    case "zoomIn":
      return zoom(1);
    case "zoomOut":
      return zoom(-1);
    case "zoomReset":
      return useSettings.getState().set({ fontSize: defaults.fontSize });
    case "split":
      return void (tab && duplicatePane(tab.activePaneId, "split"));
    case "closePane":
      return void (tab && closePane(tab.activePaneId));
    case "find":
      return tab && openTerminalSearch(tab.activePaneId);
    case "broadcast":
      return tab && tab.panes.length > 1 ? patchTab(tab.id, { broadcast: !tab.broadcast }) : undefined;
  }
}

export function useGlobalShortcuts() {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const id = matchShortcut(e);
      const n = matchTabNumber(e);
      if (!id && !n) return;
      e.preventDefault();
      // Com um diálogo aberto, o resto do app fica parado.
      if (document.querySelector(".modal-backdrop")) return;
      if (id) return run(id);
      const tab = useTabs.getState().tabs[n! - 1];
      if (tab) useTabs.getState().activate(tab.id);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}
