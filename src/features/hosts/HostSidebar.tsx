import { useMemo, useState } from "react";
import { errorMessage } from "../../api/errors";
import type { Host } from "../../api/types";
import { Icon } from "../../components/Icon";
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
        <span className="brand-mark" aria-hidden="true">
          <Icon name="terminal" size={18} />
        </span>
        <span>Kestrel</span>
      </div>

      <div className="search">
        <Icon name="search" size={14} />
        <input
          id="host-search"
          placeholder="Buscar hosts"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && groups[0]?.[1][0]) openHost(groups[0][1][0]);
          }}
        />
      </div>

      <button className="primary block" onClick={() => editHost("new")}>
        <Icon name="plus" /> Novo host
      </button>

      <div className="host-groups">
        {groups.length === 0 && (
          <p className="empty">{hosts.length ? "Nenhum host combina com a busca." : "Nenhum host salvo ainda."}</p>
        )}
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
    <li className="host-row">
      <button className="host-main" onClick={() => openHost(host)} title={`Conectar a ${host.label}`}>
        <span className={`host-avatar ${openCount ? "live" : ""}`}>
          <Icon name={host.auth.type === "privateKey" ? "key" : "server"} size={14} />
        </span>
        <span className="host-text">
          <span className="host-label">{host.label}</span>
          <span className="host-sub">
            {host.username}@{host.hostname}
            {host.port !== 22 ? `:${host.port}` : ""}
          </span>
        </span>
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
      <button className={`ghost ${panel === "snippets" ? "active" : ""}`} onClick={() => toggle("snippets")}>
        <Icon name="bolt" size={14} /> Snippets
      </button>
      <button className={`ghost ${panel === "knownHosts" ? "active" : ""}`} onClick={() => toggle("knownHosts")}>
        <Icon name="shield" size={14} /> Servidores conhecidos
      </button>
    </div>
  );
}
