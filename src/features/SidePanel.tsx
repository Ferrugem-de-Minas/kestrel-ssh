import { Icon } from "../components/Icon";
import { useUi } from "../state/uiStore";
import { KnownHostsPanel } from "./knownHosts/KnownHostsPanel";
import { SftpPanel } from "./sftp/SftpPanel";
import { SnippetsPanel } from "./snippets/SnippetsPanel";

const titles = { sftp: "Arquivos", snippets: "Snippets", knownHosts: "Servidores conhecidos" } as const;
const icons = { sftp: "folder", snippets: "bolt", knownHosts: "shield" } as const;

export function SidePanel() {
  const panel = useUi((s) => s.panel);
  const toggle = useUi((s) => s.togglePanel);
  if (!panel) return null;
  return (
    <aside className="drawer" aria-label={titles[panel]}>
      <header className="drawer-header">
        <h2>
          <Icon name={icons[panel]} size={15} />
          {titles[panel]}
        </h2>
        <button className="icon-btn" onClick={() => toggle(panel)} aria-label="Fechar painel">
          <Icon name="x" size={14} />
        </button>
      </header>
      <div className="drawer-body">
        {panel === "sftp" && <SftpPanel />}
        {panel === "snippets" && <SnippetsPanel />}
        {panel === "knownHosts" && <KnownHostsPanel />}
      </div>
    </aside>
  );
}
