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
    parsePort(bindPort, "A porta de entrada");
    if (!dynamic) parsePort(targetPort, "A porta de destino");
    const saved = await tunnelsApi.save(draft);
    await useTunnels.getState().load();
    return `Túnel "${saved.label}" salvo.`;
  };

  return (
    <EditorForm title={id ? "Editar túnel" : "Novo túnel"} onSubmit={submit}>
      <Segmented
        label="Tipo"
        value={t.kind}
        onChange={(kind) => set({ kind, targetHost: t.targetHost || "127.0.0.1" })}
        options={[
          { value: "local", label: "Local" },
          { value: "remote", label: "Remoto" },
          { value: "dynamic", label: "SOCKS" },
        ]}
      />
      <p className="hint">{tunnelHelp[t.kind]}</p>
      <TunnelRoute tunnel={draft} />
      <Field label="Servidor">
        <Select value={t.hostId} empty="Escolher…" onChange={(hostId) => set({ hostId })} options={hosts.map((h) => ({ value: h.id, label: h.label }))} />
      </Field>
      <Field label={t.kind === "remote" ? "Porta aberta no servidor" : "Porta neste computador"}>
        <input value={bindPort} inputMode="numeric" placeholder={dynamic ? "1080" : "8080"} onChange={(e) => setBindPort(e.target.value)} />
      </Field>
      {!dynamic && (
        <div className="field-pair">
          <Field label="Destino" hint={t.kind === "local" ? "Visto do servidor: 127.0.0.1 é ele mesmo." : "Visto deste computador."}>
            <input value={t.targetHost} spellCheck={false} onChange={(e) => set({ targetHost: e.target.value })} />
          </Field>
          <Field label="Porta">
            <input value={targetPort} inputMode="numeric" placeholder="5432" onChange={(e) => setTargetPort(e.target.value)} />
          </Field>
        </div>
      )}
      <Toggle
        label="Aceitar conexões de outras máquinas"
        hint={t.kind === "remote" ? "Depende também do GatewayPorts no servidor." : "Qualquer um na sua rede vai poder usar o túnel."}
        checked={t.bindAddress === "0.0.0.0"}
        onChange={(on) => set({ bindAddress: on ? "0.0.0.0" : "127.0.0.1" })}
      />
      <Field label="Nome">
        <input value={t.label} placeholder="Opcional" onChange={(e) => set({ label: e.target.value })} />
      </Field>
    </EditorForm>
  );
}
