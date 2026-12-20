import { errorMessage } from "../../api/errors";
import { tunnelsApi } from "../../api/tunnels";
import type { Tunnel } from "../../api/types";
import { IconAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { Empty, MoreButton, openMenu, PageHeader, type MenuItem } from "../../components/Menu";
import { plural } from "../../lib/format";
import { startTunnel, stopTunnel } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { useUi } from "../../state/uiStore";
import { useTunnels } from "../../state/vaultStores";
import { TunnelRoute } from "./TunnelRoute";

const kindNames = { local: "Local", remote: "Remoto", dynamic: "SOCKS" };

export function TunnelsPage() {
  const tunnels = useTunnels((s) => s.tunnels);
  const edit = useUi((s) => s.edit);
  return (
    <>
      <PageHeader title="Túneis" hint="Encaminhamento de portas. Ficam ativos enquanto o Kestrel estiver aberto.">
        <button className="primary" onClick={() => edit({ type: "tunnel" })}>
          <Icon name="plus" size={15} /> Novo túnel
        </button>
      </PageHeader>
      {tunnels.length === 0 && (
        <Empty icon="tunnel" title="Nenhum túnel ainda">
          <p>Leve uma porta de um lado para o outro por dentro do SSH.</p>
        </Empty>
      )}
      <div className="card-list">
        {tunnels.map((t) => (
          <TunnelCard key={t.id} tunnel={t} />
        ))}
      </div>
    </>
  );
}

function TunnelCard({ tunnel: t }: { tunnel: Tunnel }) {
  const status = useTunnels((s) => s.statuses[t.id]);
  const starting = useTunnels((s) => s.starting.includes(t.id));
  const { edit, notify } = useUi();
  const running = !!status?.running;

  const remove = async () => {
    const ok = await dialogs.confirm("Apagar túnel", `Apagar "${t.label}"?`, { danger: true, confirmLabel: "Apagar" });
    if (!ok) return;
    await tunnelsApi.remove(t.id).catch((e) => notify(errorMessage(e), "error"));
    await useTunnels.getState().load();
  };
  const items = (): MenuItem[] => [
    { label: "Editar", icon: "edit", onSelect: () => edit({ type: "tunnel", id: t.id }) },
    {
      label: "Copiar endereço",
      icon: "copy",
      disabled: t.kind === "remote",
      onSelect: () => void navigator.clipboard.writeText(`127.0.0.1:${t.bindPort}`).then(() => notify("Endereço copiado.")),
    },
    "separator",
    { label: "Apagar", icon: "trash", danger: true, onSelect: remove },
  ];

  return (
    <div className="card tunnel" onContextMenu={(e) => openMenu(e, items())}>
      <IconAvatar icon="tunnel" tone={running ? "ok" : status?.error ? "danger" : undefined} />
      <span className="two-lines tunnel-name">
        <strong>{t.label}</strong>
        {status?.error ? (
          <small className="error-text">{status.error}</small>
        ) : (
          <small>
            {kindNames[t.kind]}
            {running && ` · ${status.connections ? plural(status.connections, "conexão", "conexões") : "ativo"}`}
          </small>
        )}
      </span>
      <TunnelRoute tunnel={t} />
      <button className={running ? "" : "primary"} disabled={starting} onClick={() => (running ? stopTunnel(t.id) : startTunnel(t.id))}>
        <Icon name={running ? "stop" : "play"} size={13} />
        {starting ? "Conectando…" : running ? "Parar" : "Iniciar"}
      </button>
      <MoreButton label={`Opções de ${t.label}`} items={items} />
    </div>
  );
}
