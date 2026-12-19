import { HostAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { Logo } from "../../components/Logo";
import { hostAddress } from "../../lib/hostColor";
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
        <Logo size={56} />
        <h1>Para onde vamos?</h1>
        <p>Escolha um servidor para abrir um terminal. Cada conexão abre numa aba nova.</p>
        {recent.length > 0 ? (
          <>
            <div className="section-label">Recentes</div>
            <div className="host-cards">
              {recent.map((h) => (
                <button key={h.id} className="host-card" onClick={() => openHost(h)}>
                  <HostAvatar host={h} size={36} />
                  <span className="host-card-text">
                    <span className="host-card-label">{h.label}</span>
                    <span className="host-card-sub">{hostAddress(h)}</span>
                  </span>
                </button>
              ))}
              <button className="host-card add" onClick={() => editHost("new")}>
                <span className="add-icon">
                  <Icon name="plus" size={18} />
                </span>
                <span className="host-card-label">Novo host</span>
              </button>
            </div>
          </>
        ) : (
          <button className="primary large" onClick={() => editHost("new")}>
            <Icon name="plus" /> Adicionar o primeiro host
          </button>
        )}
        <div className="shortcuts">
          <span><kbd>Ctrl K</kbd> buscar host</span>
          <span><kbd>Ctrl Shift C</kbd> copiar</span>
          <span><kbd>Ctrl Shift V</kbd> colar</span>
        </div>
      </div>
    </div>
  );
}
