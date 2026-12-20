import { tr } from "../../lib/i18n";
import { useEffect } from "react";
import type { PaneLayout } from "../../api/types";
import { Icon, type IconName } from "../../components/Icon";
import { duplicatePane, splitWithHost } from "../../services/connectFlow";
import { terminalRegistry } from "../../services/terminalRegistry";
import { dialogs } from "../../state/dialogsStore";
import { findHost } from "../../state/hostsStore";
import { useActiveTab, useTabs, type Tab } from "../../state/tabsStore";
import { useUi, type TerminalPanel } from "../../state/uiStore";
import { paneGrid, paneSpan } from "./paneGrid";
import { PaneView } from "./PaneView";
import { SidePanel } from "./SidePanel";
import { StatusBar } from "./StatusBar";

/** Todas as abas ficam montadas; só a ativa aparece. */
export function TerminalView({ visible }: { visible: boolean }) {
  const tabs = useTabs((s) => s.tabs);
  const active = useActiveTab();
  return (
    <main className="terminal-view" hidden={!visible}>
      <div className="terminal-column">
        {active && <Toolbar tab={active} />}
        <div className="terminal-area">
          {tabs.map((t) => (
            <TabPanes key={t.id} tab={t} visible={visible && t.id === active?.id} />
          ))}
        </div>
        {active && <StatusBar tab={active} />}
      </div>
      {visible && <SidePanel />}
    </main>
  );
}

const layouts: { value: PaneLayout; label: string; icon: IconName }[] = [
  { value: "grid", label: tr("Grade", "Grid"), icon: "grid" },
  { value: "columns", label: tr("Colunas", "Columns"), icon: "columns" },
  { value: "rows", label: tr("Linhas", "Rows"), icon: "rows" },
  { value: "focus", label: tr("Um por vez", "One at a time"), icon: "focus" },
];

const panels: { id: TerminalPanel; label: string; icon: IconName }[] = [
  { id: "files", label: tr("Arquivos", "Files"), icon: "folder" },
  { id: "snippets", label: "Snippets", icon: "bolt" },
  { id: "history", label: tr("Comandos", "Commands"), icon: "clock" },
  { id: "appearance", label: tr("Aparência", "Appearance"), icon: "palette" },
];

async function splitWithAnother(tab: Tab) {
  const ids = await dialogs.pickHosts(tr("Abrir ao lado", "Open side by side"), tr("Abrir", "Open"));
  for (const id of ids ?? []) {
    const host = findHost(id);
    if (host) splitWithHost(tab.id, host);
  }
}

function Toolbar({ tab }: { tab: Tab }) {
  const patchTab = useTabs((s) => s.patchTab);
  const { panel, togglePanel } = useUi();
  return (
    // Clicar na barra não tira o foco do terminal: dá para continuar digitando.
    <div className="toolbar" onMouseDown={(e) => e.preventDefault()}>
      <button className="tool" aria-label={tr("Dividir", "Split")} title={tr("Dividir com outro terminal igual (Ctrl Shift D)", "Split with another identical terminal (Ctrl Shift D)")} onClick={() => duplicatePane(tab.activePaneId, "split")}>
        <Icon name="split" size={15} /> <span className="tool-label">{tr("Dividir", "Split")}</span>
      </button>
      <button className="tool" aria-label={tr("Host ao lado", "Host alongside")} title={tr("Abrir outro host ao lado", "Open another host alongside")} onClick={() => splitWithAnother(tab)}>
        <Icon name="plus" size={15} /> <span className="tool-label">{tr("Host ao lado", "Host alongside")}</span>
      </button>
      {tab.panes.length > 1 && (
        <>
          <span className="tool-sep" />
          {layouts.map((l) => (
            <button
              key={l.value}
              className="tool"
              aria-pressed={tab.layout === l.value}
              aria-label={l.label}
              title={l.label}
              onClick={() => patchTab(tab.id, { layout: l.value })}
            >
              <Icon name={l.icon} size={15} />
            </button>
          ))}
          <span className="tool-sep" />
          <button
            className="tool broadcast"
            aria-pressed={tab.broadcast}
            aria-label={tr("Digitar em todos", "Type in all")}
            title={tr("O que você digitar vai para todos os painéis (Ctrl Shift B)", "What you type goes to all panes (Ctrl Shift B)")}
            onClick={() => patchTab(tab.id, { broadcast: !tab.broadcast })}
          >
            <Icon name="broadcast" size={15} /> <span className="tool-label">{tr("Digitar em todos", "Type in all")}</span>
          </button>
        </>
      )}
      <span className="spacer" />
      <span className="panel-tools">
        {panels.map((p) => (
          <button
            key={p.id}
            className="tool"
            aria-pressed={panel === p.id}
            aria-label={p.label}
            title={p.label}
            onClick={() => togglePanel(p.id)}
          >
            <Icon name={p.icon} size={15} /> <span className="tool-label">{p.label}</span>
          </button>
        ))}
      </span>
    </div>
  );
}

function TabPanes({ tab, visible }: { tab: Tab; visible: boolean }) {
  const focusPane = useTabs((s) => s.focusPane);
  const { panes, layout, activePaneId } = tab;
  const focus = layout === "focus" && panes.length > 1;

  // Ao mostrar a aba, ou trocar de painel ou de arranjo, o terminal certo recebe o foco.
  useEffect(() => {
    if (!visible) return;
    const raf = requestAnimationFrame(() => {
      for (const p of panes) terminalRegistry.get(p.id)?.fit();
      const typing = document.querySelector(".modal-backdrop, .palette-backdrop, .terminal-search");
      if (!typing) terminalRegistry.get(activePaneId)?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [visible, activePaneId, layout, panes.length]);

  return (
    <div className="tab-panes" hidden={!visible}>
      {focus && (
        <div className="focus-list" role="tablist" aria-label={tr("Painéis", "Panes")} aria-orientation="vertical">
          {panes.map((p) => (
            <button key={p.id} role="tab" aria-selected={p.id === activePaneId} onClick={() => focusPane(p.id)}>
              <span className={`dot ${p.status}`} />
              <span>{p.title}</span>
            </button>
          ))}
        </div>
      )}
      <div className="pane-grid" style={paneGrid(layout, focus ? 1 : panes.length)}>
        {panes.map((p, i) => (
          <PaneView
            key={p.id}
            pane={p}
            tab={tab}
            active={p.id === activePaneId}
            hidden={focus && p.id !== activePaneId}
            style={focus ? undefined : paneSpan(layout, panes.length, i)}
          />
        ))}
      </div>
    </div>
  );
}
