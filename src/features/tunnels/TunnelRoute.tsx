import { tr } from "../../lib/i18n";
import type { Tunnel, TunnelKind } from "../../api/types";
import { Icon } from "../../components/Icon";
import { findHost } from "../../state/hostsStore";

export const tunnelHelp: Record<TunnelKind, string> = {
  local: tr("Abre uma porta aqui que leva a um serviço alcançado pelo servidor. Bom para acessar um banco de dados fechado.", "Opens a port here that leads to a service the server can reach. Good for accessing a private database."),
  remote: tr("Abre uma porta no servidor que leva a um serviço deste computador. Bom para mostrar um site em desenvolvimento.", "Opens a port on the server that leads to a service on this computer. Good for showing a site in development."),
  dynamic: tr("Cria um proxy SOCKS5 aqui. O que passar por ele sai pela rede do servidor.", "Creates a SOCKS5 proxy here. What goes through it leaves from the server's network."),
};

/** Por onde o tráfego passa, da esquerda para a direita. */
export function TunnelRoute({ tunnel: t }: { tunnel: Tunnel }) {
  const server = findHost(t.hostId)?.label ?? tr("Servidor", "Server");
  const entry = t.bindPort || tr("porta", "port");
  const target = t.targetPort ? `${t.targetHost}:${t.targetPort}` : tr("endereço:porta", "address:port");
  const stops: Record<TunnelKind, [string, string][]> = {
    local: [[tr("Aqui", "Here"), `:${entry}`], [server, "ssh"], [tr("Destino", "Destination"), target]],
    remote: [[server, `:${entry}`], [tr("Aqui", "Here"), "ssh"], [tr("Destino", "Destination"), target]],
    dynamic: [[tr("Aqui", "Here"), `:${entry}`], [server, "ssh"], [tr("Destino", "Destination"), tr("qualquer um", "anyone")]],
  };
  return (
    <div className="tunnel-route">
      {stops[t.kind].map(([name, detail], i) => (
        <span key={i} className="stop">
          {i > 0 && <Icon name="arrowRight" size={14} />}
          <span className="two-lines">
            <strong>{name}</strong>
            <small className="mono">{detail}</small>
          </span>
        </span>
      ))}
    </div>
  );
}
