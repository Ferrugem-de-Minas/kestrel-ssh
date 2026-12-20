import { useEffect, useRef, type CSSProperties, type MouseEvent } from "react";
import { Icon } from "../../components/Icon";
import { openMenu, type MenuItem } from "../../components/Menu";
import { findTheme } from "../../lib/terminalThemes";
import { closePane, connectPane, duplicatePane } from "../../services/connectFlow";
import { terminalRegistry } from "../../services/terminalRegistry";
import { hostTheme, type TerminalSession } from "../../services/terminalSession";
import { useHosts } from "../../state/hostsStore";
import { useSettings } from "../../state/settingsStore";
import { paneHostId, useTabs, type Pane, type Tab } from "../../state/tabsStore";
import { saveWorkspace } from "../workspaces/saveWorkspace";
import { Suggestions } from "./Suggestions";
import { openTerminalSearch, TerminalSearch } from "./TerminalSearch";

interface Props {
  pane: Pane;
  tab: Tab;
  active: boolean;
  hidden: boolean;
  style?: CSSProperties;
}

function paneMenu(session: TerminalSession, pane: Pane, tab: Tab): MenuItem[] {
  return [
    { label: "Copiar", icon: "copy", hint: "Ctrl Shift C", disabled: !session.term.hasSelection(), onSelect: () => session.copySelection() },
    { label: "Colar", hint: "Ctrl Shift V", onSelect: () => session.paste() },
    { label: "Selecionar tudo", onSelect: () => session.term.selectAll() },
    { label: "Buscar…", icon: "search", hint: "Ctrl Shift F", onSelect: () => openTerminalSearch(pane.id) },
    { label: "Limpar a tela", onSelect: () => session.term.clear() },
    "separator",
    { label: "Dividir", icon: "split", hint: "Ctrl Shift D", onSelect: () => duplicatePane(pane.id, "split") },
    { label: "Duplicar em nova aba", icon: "copy", onSelect: () => duplicatePane(pane.id, "tab") },
    {
      label: "Mover para nova aba",
      icon: "detach",
      disabled: tab.panes.length < 2,
      onSelect: () => useTabs.getState().detachPane(pane.id),
    },
    { label: "Salvar como workspace…", icon: "grid", onSelect: () => saveWorkspace(tab) },
    "separator",
    { label: "Fechar", icon: "x", hint: "Ctrl Shift W", onSelect: () => closePane(pane.id) },
  ];
}

/** Empresta um <div> ao xterm do painel. */
export function PaneView({ pane, tab, active, hidden, style }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const focusPane = useTabs((s) => s.focusPane);
  const { autocomplete, rightClickPastes, terminalTheme } = useSettings();
  // Reage a mudanças no host e no grupo, de onde pode vir o tema.
  useHosts((s) => s.hosts);
  const hostId = paneHostId(pane);
  const background = findTheme(hostTheme(hostId) ?? terminalTheme).colors.background;
  const session = terminalRegistry.get(pane.id);
  const many = tab.panes.length > 1;

  useEffect(() => {
    if (ref.current) terminalRegistry.get(pane.id)?.mount(ref.current);
  }, [pane.id]);

  const onContextMenu = (e: MouseEvent) => {
    if (!session) return;
    if (!rightClickPastes) return openMenu(e, paneMenu(session, pane, tab));
    e.preventDefault();
    session.paste();
  };

  return (
    <section
      className={`pane ${many && active ? "active" : ""} ${tab.broadcast ? "broadcast" : ""}`}
      style={style}
      hidden={hidden}
      aria-label={pane.title}
      onPointerDownCapture={() => focusPane(pane.id)}
      onFocusCapture={() => focusPane(pane.id)}
    >
      {many && (
        <header className="pane-header">
          <span className={`dot ${pane.status}`} />
          <span className="pane-title">{pane.title}</span>
          {tab.broadcast && <Icon name="broadcast" size={13} />}
          <button className="icon-btn" aria-label={`Fechar ${pane.title}`} title="Fechar" onClick={() => closePane(pane.id)}>
            <Icon name="x" size={12} />
          </button>
        </header>
      )}
      <div className="pane-terminal" style={{ background }} onContextMenu={onContextMenu}>
        <div className="xterm-host" ref={ref} />
        {session && autocomplete && active && pane.status === "connected" && <Suggestions session={session} hostId={hostId} />}
        <TerminalSearch paneId={pane.id} />
        {(pane.status === "closed" || pane.status === "error") && <EndedCard pane={pane} />}
      </div>
    </section>
  );
}

function EndedCard({ pane }: { pane: Pane }) {
  const failed = pane.status === "error";
  return (
    <div className={`session-card ${failed ? "failed" : ""}`} role="status">
      <Icon name={failed ? "alert" : "plug"} size={18} />
      <div className="two-lines grow">
        <strong>{failed ? "Não foi possível conectar" : "Sessão encerrada"}</strong>
        <small>{failed ? (pane.error ?? "Falha na conexão") : "A conexão foi fechada."}</small>
      </div>
      <button onClick={() => closePane(pane.id)}>Fechar</button>
      <button className="primary" onClick={() => connectPane(pane.id)}>
        <Icon name="refresh" size={14} /> Reconectar
      </button>
    </div>
  );
}
