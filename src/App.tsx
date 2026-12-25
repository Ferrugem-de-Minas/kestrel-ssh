import { tr } from "./lib/i18n";
import { useEffect } from "react";
import { errorMessage } from "./api/errors";
import { DialogHost } from "./components/DialogHost";
import { Icon } from "./components/Icon";
import { MenuHost } from "./components/Menu";
import { EditorDrawer } from "./features/editors/EditorDrawer";
import { FilesView } from "./features/files/FilesView";
import { HostsPage } from "./features/hosts/HostsPage";
import { KeychainPage } from "./features/keychain/KeychainPage";
import { KnownHostsPage } from "./features/knownHosts/KnownHostsPage";
import { LogsPage } from "./features/logs/LogsPage";
import { CommandPalette } from "./features/shell/CommandPalette";
import { TopBar } from "./features/shell/TopBar";
import { VaultNav } from "./features/shell/VaultNav";
import { useGlobalShortcuts } from "./features/shell/useGlobalShortcuts";
import { SettingsPage } from "./features/settings/SettingsPage";
import { SnippetsPage } from "./features/snippets/SnippetsPage";
import { TerminalView } from "./features/terminal/TerminalView";
import { TunnelsPage } from "./features/tunnels/TunnelsPage";
import { WorkspacesPage } from "./features/workspaces/WorkspacesPage";
import { McpHost } from "./mcp/McpHost";
import { listenAuthPrompts } from "./services/connectFlow";
import { useHosts } from "./state/hostsStore";
import { useTeams } from "./state/teamsStore";
import { useUi, type VaultPage } from "./state/uiStore";
import { useKeychain, useSnippets, useTunnels, useWorkspaces } from "./state/vaultStores";

const pages: Record<VaultPage, () => React.ReactNode> = {
  hosts: HostsPage,
  keychain: KeychainPage,
  tunnels: TunnelsPage,
  snippets: SnippetsPage,
  workspaces: WorkspacesPage,
  knownHosts: KnownHostsPage,
  logs: LogsPage,
  settings: SettingsPage,
};

/** Com algum túnel ativo, confere de tempos em tempos se ele caiu. */
function useTunnelWatch() {
  const active = useTunnels((s) => Object.values(s.statuses).some((t) => t.running));
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => useTunnels.getState().refresh().catch(() => {}), 2500);
    return () => clearInterval(timer);
  }, [active]);
}

/** Os cofres de equipe sincronizam ao abrir o app e de tempos em tempos. */
const TEAM_SYNC = 5 * 60 * 1000;
function useTeamSync() {
  useEffect(() => {
    const { load, syncAll } = useTeams.getState();
    load().then(syncAll).catch((e) => useUi.getState().notify(errorMessage(e), "error"));
    const timer = setInterval(() => void syncAll(), TEAM_SYNC);
    return () => clearInterval(timer);
  }, []);
}

export default function App() {
  const view = useUi((s) => s.view);

  useEffect(() => {
    const notify = useUi.getState().notify;
    for (const store of [useHosts, useKeychain, useSnippets, useTunnels, useWorkspaces]) {
      store.getState().load().catch((e) => notify(errorMessage(e), "error"));
    }
    const stop = listenAuthPrompts();
    return () => void stop.then((f) => f());
  }, []);

  useGlobalShortcuts();
  useTunnelWatch();
  useTeamSync();

  const Page = view.kind === "vault" ? pages[view.page] : null;
  return (
    <div className="app">
      <TopBar />
      <div className="app-body">
        {Page && (
          <>
            <VaultNav />
            <main className="page">
              <Page />
            </main>
            <EditorDrawer />
          </>
        )}
        {/* Ficam montados: trocar de tela não pode derrubar terminais nem a navegação de arquivos. */}
        <FilesView visible={view.kind === "files"} />
        <TerminalView visible={view.kind === "tab"} />
      </div>
      <CommandPalette />
      <DialogHost />
      <MenuHost />
      <McpHost />
      <Toasts />
    </div>
  );
}

function Toasts() {
  const toasts = useUi((s) => s.toasts);
  const dismiss = useUi((s) => s.dismiss);
  return (
    <div className="toasts" role="status">
      {toasts.map((t) => (
        <div key={t.id} className={`toast ${t.tone}`}>
          <Icon name={t.tone === "error" ? "alert" : "check"} size={16} />
          <span>{t.text}</span>
          <button className="icon-btn" aria-label={tr("Dispensar", "Dismiss")} onClick={() => dismiss(t.id)}>
            <Icon name="x" size={12} />
          </button>
        </div>
      ))}
    </div>
  );
}
