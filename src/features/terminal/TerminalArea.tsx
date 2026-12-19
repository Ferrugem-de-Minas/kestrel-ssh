import { useEffect, useRef, useState } from "react";
import { HostAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { hostAddress } from "../../lib/hostColor";
import { closeTab, reconnectTab } from "../../services/connectFlow";
import { terminalRegistry } from "../../services/terminalRegistry";
import { useHosts } from "../../state/hostsStore";
import { useTabs, type Tab, type TabStatus } from "../../state/tabsStore";
import { Welcome } from "./Welcome";

const statusText: Record<TabStatus, string> = {
  connecting: "Conectando…",
  connected: "Conectado",
  closed: "Desconectado",
  error: "Falha na conexão",
};

export function TerminalArea() {
  const tabs = useTabs((s) => s.tabs);
  const activeId = useTabs((s) => s.activeId);
  if (tabs.length === 0) return <Welcome />;
  return (
    <div className="terminal-column">
      <div className="terminal-area">
        {tabs.map((t) => (
          <TerminalView key={t.id} tab={t} visible={t.id === activeId} />
        ))}
      </div>
      <StatusBar />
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
  const failed = tab.status === "error";

  return (
    <div className="terminal-view" style={{ display: visible ? "flex" : "none" }}>
      <div className="xterm-host" ref={ref} />
      {ended && (
        <div className={`session-card ${failed ? "failed" : ""}`} role="status">
          <span className="session-card-icon">
            <Icon name={failed ? "alert" : "plug"} size={18} />
          </span>
          <div className="session-card-text">
            <strong>{failed ? "Não foi possível conectar" : "Sessão encerrada"}</strong>
            <span>{failed ? (tab.error ?? "Falha na conexão") : "A conexão com o servidor foi fechada."}</span>
          </div>
          <div className="session-card-actions">
            <button onClick={() => closeTab(tab.id)}>Fechar aba</button>
            <button className="primary" onClick={() => reconnectTab(tab.id)}>
              <Icon name="refresh" size={14} /> Reconectar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Linha de baixo: estado, endereço e tamanho do terminal da aba ativa. */
function StatusBar() {
  const tab = useTabs((s) => s.tabs.find((t) => t.id === s.activeId) ?? null);
  const host = useHosts((s) => s.hosts.find((h) => h.id === tab?.hostId) ?? null);
  const [size, setSize] = useState<{ cols: number; rows: number } | null>(null);

  useEffect(() => {
    const session = tab ? terminalRegistry.get(tab.id) : undefined;
    if (!session) return setSize(null);
    setSize(session.size());
    const sub = session.term.onResize(setSize);
    return () => sub.dispose();
  }, [tab?.id]);

  if (!tab) return null;
  return (
    <footer className="statusbar">
      <span className={`status-pill ${tab.status}`}>
        <span className={`dot ${tab.status}`} />
        {statusText[tab.status]}
      </span>
      {host && (
        <>
          <span className="status-host">
            <HostAvatar host={host} size={16} />
            {hostAddress(host)}
          </span>
          <span className="status-item">
            <Icon name={host.auth.type === "privateKey" ? "key" : "lock"} size={12} />
            {host.auth.type === "privateKey" ? "Chave" : "Senha"}
          </span>
        </>
      )}
      <span className="status-spacer" />
      {size && (
        <span className="status-item mono">
          {size.cols}×{size.rows}
        </span>
      )}
      <span className="status-item">UTF-8</span>
    </footer>
  );
}
