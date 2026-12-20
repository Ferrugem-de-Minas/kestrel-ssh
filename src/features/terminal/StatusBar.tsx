import { tr } from "../../lib/i18n";
import { useEffect, useState } from "react";
import type { PtySize } from "../../api/types";
import { hostAddress, osName } from "../../lib/hostColor";
import { terminalRegistry } from "../../services/terminalRegistry";
import { useHosts } from "../../state/hostsStore";
import { paneHostId, type PaneStatus, type Tab } from "../../state/tabsStore";

const statusText: Record<PaneStatus, string> = {
  connecting: tr("Conectando…", "Connecting…"),
  connected: tr("Conectado", "Connected"),
  closed: tr("Desconectado", "Disconnected"),
  error: tr("Falha na conexão", "Connection failed"),
};

/** Linha de baixo: estado, endereço, caminho e tamanho do terminal ativo. */
export function StatusBar({ tab }: { tab: Tab }) {
  const pane = tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0];
  const hosts = useHosts((s) => s.hosts);
  const host = hosts.find((h) => h.id === paneHostId(pane));
  const [size, setSize] = useState<PtySize | null>(null);

  useEffect(() => {
    const session = terminalRegistry.get(pane.id);
    if (!session) return setSize(null);
    setSize(session.size());
    const sub = session.term.onResize(setSize);
    return () => sub.dispose();
  }, [pane.id]);

  const jumps = host?.jumpHostIds.flatMap((id) => hosts.find((h) => h.id === id)?.label ?? []);
  const os = osName(host?.os ?? null);
  return (
    <footer className="statusbar">
      <span className={`status ${pane.status}`}>
        <span className={`dot ${pane.status}`} />
        {statusText[pane.status]}
      </span>
      <span className="mono">{host ? hostAddress(host) : pane.title}</span>
      {!!jumps?.length && <span>via {jumps.join(" → ")}</span>}
      {host?.agentForwarding && <span>{tr("agente encaminhado", "agent forwarded")}</span>}
      <span className="spacer" />
      {os && <span>{os}</span>}
      {size && (
        <span className="mono">
          {size.cols}×{size.rows}
        </span>
      )}
    </footer>
  );
}
