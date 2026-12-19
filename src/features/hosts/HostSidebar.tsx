import { useMemo, useState } from "react";
import { errorMessage } from "../../api/errors";
import type { Host } from "../../api/types";
import { HostAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { Logo } from "../../components/Logo";
import { hostAddress } from "../../lib/hostColor";
import { openHost } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { groupHosts, useHosts } from "../../state/hostsStore";
import { useTabs } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";

export function HostSidebar() {
  const hosts = useHosts((s) => s.hosts);
  const [filter, setFilter] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const groups = useMemo(() => groupHosts(hosts, filter), [hosts, filter]);
  const editHost = useUi((s) => s.editHost);

  return (
    <nav className="sidebar" aria-label="Hosts">
      <div className="brand">
        <Logo size={26} />
        <span className="brand-name">Kestrel</span>
        <button className="icon-btn brand-add" onClick={() => editHost("new")} title="Novo host" aria-label="Novo host">
          <Icon name="plus" size={16} />
        </button>
      </div>

      <div className="search">
        <Icon name="search" size={14} />
        <input
          id="host-search"
          placeholder="Buscar ou conectar"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && groups[0]?.[1][0]) openHost(groups[0][1][0]);
            if (e.key === "Escape") setFilter("");
          }}
        />
        <kbd>Ctrl K</kbd>
      </div>

      <div className="host-groups">
        {groups.length === 0 &&
          (hosts.length ? (
            <p className="empty">Nenhum host combina com “{filter}”.</p>
          ) : (
            <div className="sidebar-empty">
              <p>Nenhum host salvo ainda.</p>
              <button className="primary" onClick={() => editHost("new")}>
                <Icon name="plus" size={14} /> Novo host
              </button>
            </div>
          ))}
        {groups.map(([group, list]) => {
          const key = group || "__none";
          const isCollapsed = collapsed[key] && !filter;
          return (
            <section key={key} className="host-group">
              <button
                className="group-title"
                aria-expanded={!isCollapsed}
                onClick={() => setCollapsed({ ...collapsed, [key]: !collapsed[key] })}
              >
                <span className={`chev ${isCollapsed ? "" : "open"}`}>
                  <Icon name="chevron" size={12} />
                </span>
                {group || "Sem grupo"}
                <span className="count">{list.length}</span>
              </button>
              {!isCollapsed && (
                <ul>
                  {list.map((h) => (
                    <HostRow key={h.id} host={h} />
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>

      <SidebarFooter />
    </nav>
  );
}

function HostRow({ host }: { host: Host }) {
  const editHost = useUi((s) => s.editHost);
  const notify = useUi((s) => s.notify);
  const remove = useHosts((s) => s.remove);
  const openCount = useTabs((s) => s.tabs.filter((t) => t.hostId === host.id && t.status === "connected").length);
  const isActive = useTabs((s) => s.tabs.find((t) => t.id === s.activeId)?.hostId === host.id);

  const onDelete = async () => {
    const ok = await dialogs.confirm(
      "Apagar host",
      `Apagar "${host.label}"? A senha guardada no keychain também será apagada.`,
      { danger: true, confirmLabel: "Apagar" },
    );
    if (!ok) return;
    try {
      await remove(host.id);
      notify(`"${host.label}" foi apagado.`);
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  };

  return (
    <li className={`host-row ${isActive ? "current" : ""}`}>
      <button className="host-main" onClick={() => openHost(host)} title={`Conectar a ${host.label}`}>
        <HostAvatar host={host} live={openCount > 0} />
        <span className="host-text">
          <span className="host-label">
            {host.label}
            {host.auth.type === "privateKey" && (
              <span className="host-key" title="Entra com chave privada">
                <Icon name="key" size={11} />
              </span>
            )}
          </span>
          <span className="host-sub">{hostAddress(host)}</span>
        </span>
        {openCount > 1 && <span className="host-count" title={`${openCount} abas conectadas`}>{openCount}</span>}
      </button>
      <span className="row-actions">
        <button className="icon-btn" onClick={() => editHost(host.id)} aria-label={`Editar ${host.label}`}>
          <Icon name="edit" size={14} />
        </button>
        <button className="icon-btn danger" onClick={onDelete} aria-label={`Apagar ${host.label}`}>
          <Icon name="trash" size={14} />
        </button>
      </span>
    </li>
  );
}

function SidebarFooter() {
  const panel = useUi((s) => s.panel);
  const toggle = useUi((s) => s.togglePanel);
  return (
    <div className="sidebar-footer">
      <button className={`ghost ${panel === "knownHosts" ? "active" : ""}`} onClick={() => toggle("knownHosts")}>
        <Icon name="shield" size={15} /> Servidores conhecidos
      </button>
    </div>
  );
}
