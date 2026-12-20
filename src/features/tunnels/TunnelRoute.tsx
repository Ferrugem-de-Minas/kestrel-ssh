import type { Tunnel, TunnelKind } from "../../api/types";
import { Icon } from "../../components/Icon";
import { findHost } from "../../state/hostsStore";

export const tunnelHelp: Record<TunnelKind, string> = {
  local: "Abre uma porta aqui que leva a um serviço alcançado pelo servidor. Bom para acessar um banco de dados fechado.",
  remote: "Abre uma porta no servidor que leva a um serviço deste computador. Bom para mostrar um site em desenvolvimento.",
  dynamic: "Cria um proxy SOCKS5 aqui. O que passar por ele sai pela rede do servidor.",
};

/** Por onde o tráfego passa, da esquerda para a direita. */
export function TunnelRoute({ tunnel: t }: { tunnel: Tunnel }) {
  const server = findHost(t.hostId)?.label ?? "Servidor";
  const entry = t.bindPort || "porta";
  const target = t.targetPort ? `${t.targetHost}:${t.targetPort}` : "endereço:porta";
  const stops: Record<TunnelKind, [string, string][]> = {
    local: [["Aqui", `:${entry}`], [server, "ssh"], ["Destino", target]],
    remote: [[server, `:${entry}`], ["Aqui", "ssh"], ["Destino", target]],
    dynamic: [["Aqui", `:${entry}`], [server, "ssh"], ["Destino", "qualquer um"]],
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
