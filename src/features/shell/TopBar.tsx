import { tr } from "../../lib/i18n";
import { useEffect, useState, type CSSProperties } from "react";
import { Icon, type IconName } from "../../components/Icon";
import { Logo } from "../../components/Logo";
import { openMenu, openMenuBelow, type MenuItem } from "../../components/Menu";
import { hostColor } from "../../lib/hostColor";
import { McpButton } from "../../mcp/McpPanel";
import { closeTab, duplicatePane, openLocal } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { useHosts } from "../../state/hostsStore";
import { paneHostId, tabTitle, useTabs, type PaneStatus, type Tab } from "../../state/tabsStore";
import { useTransfers } from "../../state/transfersStore";
import { useUi } from "../../state/uiStore";
import { saveWorkspace } from "../workspaces/saveWorkspace";

const statusLabel: Record<PaneStatus, string> = {
  connecting: tr("Conectando", "Connecting"),
  connected: tr("Conectado", "Connected"),
  closed: tr("Desconectado", "Disconnected"),
  error: tr("Erro", "Error"),
};

/** O pior estado entre os painéis é o que merece atenção. */
function tabStatus(t: Tab): PaneStatus {
  const order: PaneStatus[] = ["error", "connecting", "closed", "connected"];
  return order.find((s) => t.panes.some((p) => p.status === s)) ?? "connected";
}

export function TopBar() {
  const { tabs, activeId, activate, moveTab } = useTabs();
  const view = useUi((s) => s.view);
  const go = useUi((s) => s.go);
  const show = useUi((s) => s.show);
  const openPalette = useUi((s) => s.openPalette);
  const transferring = useTransfers((s) => s.transfers.some((t) => t.status === "running"));
  // Reordenar arrastando com o mouse (mais confiável que drag-and-drop HTML5 nos WebViews).
  const [dragging, setDragging] = useState<string | null>(null);

  useEffect(() => {
    if (!dragging) return;
    const stop = () => setDragging(null);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, [dragging]);

  return (
    <header className="topbar">
      <Logo size={24} />
      <nav className="places" aria-label={tr("Seções", "Sections")}>
        <button className={view.kind === "vault" ? "on" : ""} onClick={() => go("hosts")}>
          {tr("Cofre", "Vault")}
        </button>
        <button className={view.kind === "files" ? "on" : ""} onClick={() => show({ kind: "files" })}>
          {tr("Arquivos", "Files")}
          {transferring && <span className="dot connecting" aria-label={tr("Transferindo", "Transferring")} />}
        </button>
      </nav>
      <div className="tabs" role="tablist" aria-label={tr("Terminais abertos", "Open terminals")}>
        {tabs.map((t, i) => (
          <TabButton
            key={t.id}
            tab={t}
            active={view.kind === "tab" && t.id === activeId}
            dragging={dragging === t.id}
            onSelect={() => activate(t.id)}
            onGrab={() => setDragging(t.id)}
            onEnter={() => {
              const from = tabs.findIndex((x) => x.id === dragging);
              if (from >= 0 && from !== i) moveTab(from, i);
            }}
          />
        ))}
        <button className="icon-btn tab-new" onClick={(e) => openMenuBelow(e, newTabItems())} title={tr("Novo terminal", "New terminal")} aria-label={tr("Novo terminal", "New terminal")}>
          <Icon name="plus" size={15} />
        </button>
      </div>
      <McpButton className="palette-button" />
      <button className="palette-button" onClick={() => openPalette(true)} title={tr("Paleta de comandos (Ctrl Shift P)", "Command palette (Ctrl Shift P)")}>
        <Icon name="search" size={14} />
        <span>{tr("Buscar", "Search")}</span>
        <kbd>Ctrl K</kbd>
      </button>
    </header>
  );
}

function newTabItems(): MenuItem[] {
  const ui = useUi.getState();
  return [
    { label: tr("Terminal local", "Local terminal"), icon: "laptop", hint: "Ctrl Shift T", onSelect: openLocal },
    { label: tr("Conectar a um host…", "Connect to a host…"), icon: "server", hint: "Ctrl Shift P", onSelect: () => ui.openPalette(true) },
    { label: tr("Abrir um workspace…", "Open a workspace…"), icon: "grid", onSelect: () => ui.go("workspaces") },
  ];
}

interface TabButtonProps {
  tab: Tab;
  active: boolean;
  dragging: boolean;
  onSelect: () => void;
  onGrab: () => void;
  onEnter: () => void;
}

function TabButton({ tab, active, dragging, onSelect, onGrab, onEnter }: TabButtonProps) {
  const pane = tab.panes.find((p) => p.id === tab.activePaneId) ?? tab.panes[0];
  const host = useHosts((s) => s.hosts.find((h) => h.id === paneHostId(pane)));
  const status = tabStatus(tab);
  const title = tabTitle(tab);
  const icon: IconName | null = pane.target.type === "local" ? "laptop" : pane.target.type === "serial" ? "plug" : null;

  const menu = (): MenuItem[] => {
    const { tabs, activeId, patchTab, mergeTab } = useTabs.getState();
    const other = tabs.find((t) => t.id === activeId && t.id !== tab.id);
    return [
      {
        label: tr("Renomear…", "Rename…"),
        icon: "edit",
        onSelect: async () => {
          const r = await dialogs.askForm(tr("Renomear aba", "Rename tab"), [{ name: "name", label: tr("Nome", "Name"), initial: title }]);
          if (r) patchTab(tab.id, { name: r.name.trim() || null });
        },
      },
      { label: tr("Duplicar", "Duplicate"), icon: "copy", onSelect: () => duplicatePane(pane.id, "tab") },
      ...(other
        ? [{ label: tr(`Juntar a "${tabTitle(other)}"`, `Merge into "${tabTitle(other)}"`), icon: "split" as const, onSelect: () => mergeTab(tab.id, other.id) }]
        : []),
      { label: tr("Salvar como workspace…", "Save as workspace…"), icon: "grid", onSelect: () => saveWorkspace(tab) },
      "separator",
      {
        label: tr("Fechar as outras", "Close the others"),
        disabled: tabs.length < 2,
        onSelect: async () => {
          for (const t of tabs) if (t.id !== tab.id) await closeTab(t);
        },
      },
      { label: tr("Fechar", "Close"), icon: "x", onSelect: () => closeTab(tab) },
    ];
  };

  return (
    <div
      role="tab"
      tabIndex={0}
      aria-selected={active}
      className={`tab ${active ? "active" : ""} ${dragging ? "dragging" : ""}`}
      style={{ "--host": host ? hostColor(host) : "var(--muted)" } as CSSProperties}
      title={`${title} · ${statusLabel[status]}`}
      onClick={onSelect}
      onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && onSelect()}
      onAuxClick={(e) => e.button === 1 && closeTab(tab)}
      onContextMenu={(e) => openMenu(e, menu())}
      onPointerDown={(e) => e.button === 0 && onGrab()}
      onPointerEnter={onEnter}
    >
      <span className={`dot ${status}`} aria-label={statusLabel[status]} />
      {icon && <Icon name={icon} size={14} />}
      <span className="tab-title">{title}</span>
      {tab.panes.length > 1 && <span className="count">{tab.panes.length}</span>}
      <button
        className="tab-close"
        aria-label={tr(`Fechar ${title}`, `Close ${title}`)}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={(e) => {
          e.stopPropagation();
          closeTab(tab);
        }}
      >
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}
