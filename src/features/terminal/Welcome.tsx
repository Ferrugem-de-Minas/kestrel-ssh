import { Icon } from "../../components/Icon";
import { openHost } from "../../services/connectFlow";
import { useHosts } from "../../state/hostsStore";
import { useUi } from "../../state/uiStore";

export function Welcome() {
  const hosts = useHosts((s) => s.hosts);
  const editHost = useUi((s) => s.editHost);
  const recent = [...hosts].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 6);

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <h1>Para onde vamos?</h1>
        <p>Escolha um host para abrir um terminal. Cada conexão abre numa aba nova.</p>
        {recent.length > 0 ? (
          <div className="host-cards">
            {recent.map((h) => (
              <button key={h.id} className="host-card" onClick={() => openHost(h)}>
                <span className="host-card-icon">
                  <Icon name={h.auth.type === "privateKey" ? "key" : "server"} size={18} />
                </span>
                <span className="host-card-label">{h.label}</span>
                <span className="host-card-sub">
                  {h.username}@{h.hostname}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <button className="primary" onClick={() => editHost("new")}>
            <Icon name="plus" /> Adicionar o primeiro host
          </button>
        )}
      </div>
    </div>
  );
}
