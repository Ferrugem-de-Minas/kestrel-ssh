import { tr } from "../../lib/i18n";
import { useState } from "react";
import { tunnelsApi } from "../../api/tunnels";
import type { Tunnel } from "../../api/types";
import { Field, Segmented, Select, Toggle } from "../../components/fields";
import { useHosts } from "../../state/hostsStore";
import { useTunnels } from "../../state/vaultStores";
import { TunnelRoute, tunnelHelp } from "../tunnels/TunnelRoute";
import { EditorForm } from "./EditorForm";
import { parsePort } from "./shared";

const blank: Tunnel = {
  id: "",
  label: "",
  kind: "local",
  hostId: "",
  bindAddress: "127.0.0.1",
  bindPort: 0,
  targetHost: "127.0.0.1",
  targetPort: 0,
};

export function TunnelEditor({ id }: { id?: string }) {
  const hosts = useHosts((s) => s.hosts).filter((h) => h.protocol !== "telnet");
  const [t, setTunnel] = useState<Tunnel>(() => useTunnels.getState().tunnels.find((x) => x.id === id) ?? blank);
  const set = (patch: Partial<Tunnel>) => setTunnel((x) => ({ ...x, ...patch }));
  const [bindPort, setBindPort] = useState(t.bindPort ? String(t.bindPort) : "");
  const [targetPort, setTargetPort] = useState(t.targetPort ? String(t.targetPort) : "");
  const dynamic = t.kind === "dynamic";
  const draft: Tunnel = { ...t, bindPort: Number(bindPort) || 0, targetPort: Number(targetPort) || 0 };

  const submit = async () => {
    parsePort(bindPort, tr("A porta de entrada", "The listening port"));
    if (!dynamic) parsePort(targetPort, tr("A porta de destino", "The destination port"));
    const saved = await tunnelsApi.save(draft);
    await useTunnels.getState().load();
    return tr(`Túnel "${saved.label}" salvo.`, `Tunnel "${saved.label}" saved.`);
  };

  return (
    <EditorForm title={id ? tr("Editar túnel", "Edit tunnel") : tr("Novo túnel", "New tunnel")} onSubmit={submit}>
      <Segmented
        label={tr("Tipo", "Type")}
        value={t.kind}
        onChange={(kind) => set({ kind, targetHost: t.targetHost || "127.0.0.1" })}
        options={[
          { value: "local", label: "Local" },
          { value: "remote", label: tr("Remoto", "Remote") },
          { value: "dynamic", label: "SOCKS" },
        ]}
      />
      <p className="hint">{tunnelHelp[t.kind]}</p>
      <TunnelRoute tunnel={draft} />
      <Field label={tr("Servidor", "Server")}>
        <Select value={t.hostId} empty={tr("Escolher…", "Choose…")} onChange={(hostId) => set({ hostId })} options={hosts.map((h) => ({ value: h.id, label: h.label }))} />
      </Field>
      <Field label={t.kind === "remote" ? tr("Porta aberta no servidor", "Port opened on the server") : tr("Porta neste computador", "Port on this computer")}>
        <input value={bindPort} inputMode="numeric" placeholder={dynamic ? "1080" : "8080"} onChange={(e) => setBindPort(e.target.value)} />
      </Field>
      {!dynamic && (
        <div className="field-pair">
          <Field label={tr("Destino", "Destination")} hint={t.kind === "local" ? tr("Visto do servidor: 127.0.0.1 é ele mesmo.", "As seen from the server: 127.0.0.1 is the server itself.") : tr("Visto deste computador.", "As seen from this computer.")}>
            <input value={t.targetHost} spellCheck={false} onChange={(e) => set({ targetHost: e.target.value })} />
          </Field>
          <Field label={tr("Porta", "Port")}>
            <input value={targetPort} inputMode="numeric" placeholder="5432" onChange={(e) => setTargetPort(e.target.value)} />
          </Field>
        </div>
      )}
      <Toggle
        label={tr("Aceitar conexões de outras máquinas", "Accept connections from other machines")}
        hint={t.kind === "remote" ? tr("Depende também do GatewayPorts no servidor.", "Also depends on GatewayPorts on the server.") : tr("Qualquer um na sua rede vai poder usar o túnel.", "Anyone on your network will be able to use the tunnel.")}
        checked={t.bindAddress === "0.0.0.0"}
        onChange={(on) => set({ bindAddress: on ? "0.0.0.0" : "127.0.0.1" })}
      />
      <Field label={tr("Nome", "Name")}>
        <input value={t.label} placeholder={tr("Opcional", "Optional")} onChange={(e) => set({ label: e.target.value })} />
      </Field>
    </EditorForm>
  );
}
