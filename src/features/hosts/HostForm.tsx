import { open } from "@tauri-apps/plugin-dialog";
import { useMemo, useState } from "react";
import { errorMessage } from "../../api/errors";
import type { Host, HostDraft, SecretChange } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { useHosts } from "../../state/hostsStore";
import { useUi } from "../../state/uiStore";

/** Abre o formulário quando `editingHostId` está definido. */
export function HostFormHost() {
  const editing = useUi((s) => s.editingHostId);
  const hosts = useHosts((s) => s.hosts);
  if (!editing) return null;
  const host = editing === "new" ? null : (hosts.find((h) => h.id === editing) ?? null);
  return <HostForm key={editing} host={host} />;
}

function HostForm({ host }: { host: Host | null }) {
  const close = () => useUi.getState().editHost(null);
  const notify = useUi((s) => s.notify);
  const save = useHosts((s) => s.save);
  const allHosts = useHosts((s) => s.hosts);
  const groups = useMemo(
    () => [...new Set(allHosts.map((h) => h.group).filter(Boolean))] as string[],
    [allHosts],
  );

  const [label, setLabel] = useState(host?.label ?? "");
  const [hostname, setHostname] = useState(host?.hostname ?? "");
  const [port, setPort] = useState(String(host?.port ?? 22));
  const [username, setUsername] = useState(host?.username ?? "");
  const [group, setGroup] = useState(host?.group ?? "");
  const [authType, setAuthType] = useState<"password" | "privateKey">(host?.auth.type ?? "password");
  const [keyPath, setKeyPath] = useState(host?.auth.type === "privateKey" ? host.auth.keyPath : "");
  const [secret, setSecret] = useState("");
  const [saveSecret, setSaveSecret] = useState(host ? host.hasSavedSecret : true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const secretLabel = authType === "password" ? "Senha" : "Passphrase da chave (opcional)";
  const secretPlaceholder = useMemo(() => {
    if (host?.hasSavedSecret) return "•••••••• (guardada; digite para trocar)";
    return authType === "password" ? "Deixe vazio para perguntar ao conectar" : "Se a chave tiver passphrase";
  }, [host, authType]);

  const pickKey = async () => {
    const file = await open({ multiple: false, directory: false, title: "Escolha a chave privada" });
    if (typeof file === "string") setKeyPath(file);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const portNum = Number(port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      setError("A porta precisa ser um número entre 1 e 65535.");
      return;
    }
    const draft: HostDraft = {
      label,
      hostname,
      port: portNum,
      username,
      group: group || null,
      auth: authType === "password" ? { type: "password" } : { type: "privateKey", keyPath },
    };
    let change: SecretChange = { action: "keep" };
    if (!saveSecret) change = { action: "clear" };
    else if (secret) change = { action: "set", value: secret };

    setBusy(true);
    try {
      const saved = await save(host?.id ?? null, draft, change);
      notify(host ? `"${saved.label}" foi atualizado.` : `"${saved.label}" foi adicionado.`);
      close();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      title={host ? `Editar ${host.label}` : "Novo host"}
      onClose={close}
      width={540}
      icon="server"
      footer={
        <>
          <button onClick={close}>Cancelar</button>
          <button className="primary" type="submit" form="host-form" disabled={busy}>
            {busy ? "Salvando…" : "Salvar"}
          </button>
        </>
      }
    >
      <form id="host-form" className="form-grid" onSubmit={submit}>
        <label className="field span-2">
          <span>Endereço</span>
          <input
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            placeholder="servidor.exemplo.com ou 192.168.0.10"
            autoCapitalize="off"
            spellCheck={false}
            required
          />
        </label>
        <label className="field">
          <span>Porta</span>
          <input value={port} onChange={(e) => setPort(e.target.value)} inputMode="numeric" />
        </label>
        <label className="field span-2">
          <span>Usuário</span>
          <input
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            autoCapitalize="off"
            spellCheck={false}
            required
          />
        </label>
        <label className="field">
          <span>Grupo</span>
          <input value={group} onChange={(e) => setGroup(e.target.value)} list="host-groups" placeholder="Opcional" />
          <datalist id="host-groups">
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </label>
        <label className="field span-3">
          <span>Nome (opcional)</span>
          <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="usuário@endereço" />
        </label>

        <fieldset className="segmented span-3">
          <legend>Autenticação</legend>
          <label className={authType === "password" ? "on" : ""}>
            <input
              type="radio"
              name="auth"
              checked={authType === "password"}
              onChange={() => setAuthType("password")}
            />
            <Icon name="lock" size={14} /> Senha
          </label>
          <label className={authType === "privateKey" ? "on" : ""}>
            <input
              type="radio"
              name="auth"
              checked={authType === "privateKey"}
              onChange={() => setAuthType("privateKey")}
            />
            <Icon name="key" size={14} /> Chave privada
          </label>
        </fieldset>

        {authType === "privateKey" && (
          <label className="field span-3">
            <span>Arquivo da chave</span>
            <div className="input-row">
              <input
                value={keyPath}
                onChange={(e) => setKeyPath(e.target.value)}
                placeholder="~/.ssh/id_ed25519"
                spellCheck={false}
              />
              <button type="button" onClick={pickKey}>
                Escolher…
              </button>
            </div>
          </label>
        )}

        <label className="field span-3">
          <span>{secretLabel}</span>
          <input
            type="password"
            autoComplete="new-password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            placeholder={secretPlaceholder}
            disabled={!saveSecret}
          />
        </label>
        <label className="check span-3">
          <input type="checkbox" checked={saveSecret} onChange={(e) => setSaveSecret(e.target.checked)} />
          Guardar no cofre do sistema (keychain). Desmarque para nunca salvar.
        </label>

        {error && <p className="form-error span-3">{error}</p>}
      </form>
    </Modal>
  );
}
