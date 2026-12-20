import { locale, tr } from "../../lib/i18n";
import { useState } from "react";
import { HostAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { openMenu, SearchInput } from "../../components/Menu";
import { matches } from "../../lib/format";
import { runSnippetHere } from "../../services/connectFlow";
import { terminalRegistry } from "../../services/terminalRegistry";
import { findHost } from "../../state/hostsStore";
import { useHistory } from "../../state/historyStore";
import { useSettings } from "../../state/settingsStore";
import { paneHostId, useActivePane } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";
import { useSnippets } from "../../state/vaultStores";
import { FilePane } from "../files/FilePane";
import { TransferList } from "../files/TransferList";
import { ThemePicker } from "../settings/ThemePicker";
import { byPackage, snippetItems } from "../snippets/SnippetsPage";

const titles = { files: tr("Arquivos", "Files"), snippets: "Snippets", history: tr("Comandos", "Commands"), appearance: tr("Aparência", "Appearance") } as const;

export function SidePanel() {
  const { panel, togglePanel } = useUi();
  const pane = useActivePane();
  if (!panel || !pane) return null;
  return (
    <aside className="side-panel" aria-label={titles[panel]}>
      <header className="drawer-header">
        <h2>{titles[panel]}</h2>
        <button className="icon-btn" onClick={() => togglePanel(panel)} aria-label={tr("Fechar painel", "Close panel")}>
          <Icon name="x" size={14} />
        </button>
      </header>
      {panel === "files" && <PanelFiles />}
      {panel === "snippets" && <PanelSnippets />}
      {panel === "history" && <PanelHistory />}
      {panel === "appearance" && <PanelAppearance />}
    </aside>
  );
}

function PanelFiles() {
  const pane = useActivePane();
  const host = findHost(paneHostId(pane));
  if (pane?.status !== "connected" || !pane.sessionId) return <p className="none">{tr("Conecte o terminal para ver os arquivos.", "Connect the terminal to see the files.")}</p>;
  if (pane.target.type === "serial" || (host && host.protocol !== "ssh")) {
    return <p className="none">{tr("Este tipo de conexão não tem arquivos. Para um host mosh, use a tela Arquivos.", "This type of connection has no files. For a mosh host, use the Files screen.")}</p>;
  }
  return (
    <>
      <FilePane key={pane.sessionId} endpoint={pane.target.type === "local" ? null : pane.sessionId} name={pane.title} compact />
      <TransferList />
    </>
  );
}

function PanelSnippets() {
  const snippets = useSnippets((s) => s.snippets);
  const { go, edit } = useUi();
  const [filter, setFilter] = useState("");
  const create = () => {
    go("snippets");
    edit({ type: "snippet" });
  };
  return (
    <div className="drawer-body">
      <div className="row">
        <SearchInput value={filter} onChange={setFilter} placeholder={tr("Buscar snippet", "Search snippets")} />
        <button className="icon-btn" aria-label={tr("Novo snippet", "New snippet")} title={tr("Novo snippet", "New snippet")} onClick={create}>
          <Icon name="plus" size={16} />
        </button>
      </div>
      {byPackage(snippets.filter((s) => matches(filter, s.name, s.command, s.package))).map(([pkg, list]) => (
        <section key={pkg}>
          {pkg && <h3 className="section-title">{pkg}</h3>}
          {list.map((s) => (
            <div key={s.id} className="command-row" onContextMenu={(e) => openMenu(e, snippetItems(s))}>
              <button className="command-main" title={tr("Executar", "Run")} onClick={() => runSnippetHere(s, true)}>
                <strong>{s.name}</strong>
                <code>{s.command}</code>
              </button>
              <button className="icon-btn" title={tr("Colar sem executar", "Paste without running")} aria-label={tr(`Colar ${s.name}`, `Paste ${s.name}`)} onClick={() => runSnippetHere(s, false)}>
                <Icon name="arrowLeft" size={14} />
              </button>
            </div>
          ))}
        </section>
      ))}
      {snippets.length === 0 && <p className="none">{tr("Nenhum snippet ainda.", "No snippets yet.")}</p>}
    </div>
  );
}

function PanelHistory() {
  const items = useHistory((s) => s.items);
  const pane = useActivePane();
  const hostId = paneHostId(pane);
  const [filter, setFilter] = useState("");
  const [onlyHere, setOnlyHere] = useState(true);
  const visible = items.filter((i) => (!onlyHere || i.hostId === hostId) && matches(filter, i.command)).slice(0, 200);
  const paste = (command: string) => {
    const session = pane && terminalRegistry.get(pane.id);
    session?.input(command);
    session?.focus();
  };
  return (
    <div className="drawer-body">
      <SearchInput value={filter} onChange={setFilter} placeholder={tr("Buscar comando", "Search commands")} />
      <label className="check">
        <input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} />
        {tr("Só deste host", "Only from this host")}
      </label>
      {visible.map((i) => {
        const host = onlyHere ? undefined : findHost(i.hostId);
        return (
          <div key={`${i.hostId}-${i.command}`} className="command-row">
            <button className="command-main" title={tr("Colar no terminal", "Paste in the terminal")} onClick={() => paste(i.command)}>
              <code>{i.command}</code>
            </button>
            {host && <HostAvatar host={host} size={20} />}
          </div>
        );
      })}
      {visible.length === 0 && <p className="none">{tr("Os comandos que você digitar aparecem aqui.", "The commands you type appear here.")}</p>}
    </div>
  );
}

function PanelAppearance() {
  const { fontSize, set } = useSettings();
  return (
    <div className="drawer-body stack">
      <div className="row between">
        <span>{tr("Tamanho da fonte", "Font size")}</span>
        <span className="stepper">
          <button className="icon-btn" aria-label={tr("Diminuir", "Decrease")} onClick={() => set({ fontSize: Math.max(8, fontSize - 1) })}>
            −
          </button>
          <output>{fontSize.toLocaleString(locale)}</output>
          <button className="icon-btn" aria-label={tr("Aumentar", "Increase")} onClick={() => set({ fontSize: Math.min(32, fontSize + 1) })}>
            +
          </button>
        </span>
      </div>
      <ThemePicker />
      <button className="link self-start" onClick={() => useUi.getState().go("settings")}>
        {tr("Todos os ajustes", "All settings")}
      </button>
    </div>
  );
}
