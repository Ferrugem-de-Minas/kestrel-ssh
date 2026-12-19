import { useEffect, useRef } from "react";
import { Icon } from "../../components/Icon";
import { closeTab, reconnectTab } from "../../services/connectFlow";
import { terminalRegistry } from "../../services/terminalRegistry";
import { useTabs, type Tab } from "../../state/tabsStore";
import { Welcome } from "./Welcome";

export function TerminalArea() {
  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  if (tabs.length === 0) return <Welcome />;
  return (
    <div className="terminal-area">
      {tabs.map((t) => (
        <TerminalView key={t.id} tab={t} visible={t.id === activeId} />
      ))}
    </div>
  );
}

/** Empresta um <div> ao xterm da aba. Abas inativas ficam escondidas, não desmontadas. */
function TerminalView({ tab, visible }: { tab: Tab; visible: boolean }) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const session = terminalRegistry.get(tab.id);
    if (session && ref.current) session.mount(ref.current);
  }, [tab.id]);

  useEffect(() => {
    if (!visible) return;
    const session = terminalRegistry.get(tab.id);
    const raf = requestAnimationFrame(() => {
      session?.fit();
      session?.focus();
    });
    return () => cancelAnimationFrame(raf);
  }, [visible, tab.id]);

  const ended = tab.status === "closed" || tab.status === "error";

  return (
    <div className="terminal-view" style={{ display: visible ? "flex" : "none" }}>
      <div className="xterm-host" ref={ref} />
      {ended && (
        <div className="terminal-banner" role="status">
          <span>{tab.status === "error" ? (tab.error ?? "Falha na conexão") : "Sessão encerrada"}</span>
          <button className="primary" onClick={() => reconnectTab(tab.id)}>
            <Icon name="refresh" size={14} /> Reconectar
          </button>
          <button onClick={() => closeTab(tab.id)}>Fechar aba</button>
        </div>
      )}
    </div>
  );
}
