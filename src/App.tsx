import { useEffect } from "react";
import { errorMessage } from "./api/errors";
import { DialogHost } from "./components/DialogHost";
import { Icon } from "./components/Icon";
import { HostFormHost } from "./features/hosts/HostForm";
import { HostSidebar } from "./features/hosts/HostSidebar";
import { SidePanel } from "./features/SidePanel";
import { TabBar } from "./features/terminal/TabBar";
import { TerminalArea } from "./features/terminal/TerminalArea";
import { useHosts } from "./state/hostsStore";
import { useSnippets } from "./state/snippetsStore";
import { useUi } from "./state/uiStore";

export default function App() {
  const toast = useUi((s) => s.toast);

  useEffect(() => {
    const notify = useUi.getState().notify;
    useHosts.getState().load().catch((e) => notify(errorMessage(e), "error"));
    useSnippets.getState().load().catch((e) => notify(errorMessage(e), "error"));
  }, []);

  // Atalho: Ctrl/Cmd+K foca a busca de hosts.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        document.getElementById("host-search")?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  return (
    <div className="app">
      <HostSidebar />
      <main className="workspace">
        <TabBar />
        <div className="workspace-body">
          <TerminalArea />
          <SidePanel />
        </div>
      </main>
      <HostFormHost />
      <DialogHost />
      {toast && (
        <div className={`toast ${toast.tone}`} role="status">
          <Icon name={toast.tone === "error" ? "alert" : "check"} size={16} />
          {toast.text}
        </div>
      )}
    </div>
  );
}
