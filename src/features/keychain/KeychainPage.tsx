import { save } from "@tauri-apps/plugin-dialog";
import { errorMessage } from "../../api/errors";
import { keychainApi } from "../../api/keychain";
import type { Identity, KeyEntry } from "../../api/types";
import { IconAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { Empty, MoreButton, openMenu, PageHeader, type MenuItem } from "../../components/Menu";
import { installKey } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { useUi } from "../../state/uiStore";
import { useKeychain } from "../../state/vaultStores";

const algorithmName = (a: string) =>
  a.startsWith("ssh-ed25519") ? "Ed25519" : a.includes("rsa") ? "RSA" : a.replace("ecdsa-sha2-nistp", "ECDSA P-");

export function KeychainPage() {
  const { keys, identities } = useKeychain();
  const edit = useUi((s) => s.edit);
  return (
    <>
      <PageHeader title="Chaveiro" hint="Chaves privadas e senhas ficam no cofre do sistema, fora dos arquivos do app.">
        <button onClick={() => edit({ type: "identity" })}>
          <Icon name="user" size={15} /> Nova identidade
        </button>
        <button onClick={() => edit({ type: "keyImport" })}>
          <Icon name="import" size={15} /> Importar chave
        </button>
        <button className="primary" onClick={() => edit({ type: "keyGenerate" })}>
          <Icon name="plus" size={15} /> Gerar chave
        </button>
      </PageHeader>
      {keys.length + identities.length === 0 && (
        <Empty icon="key" title="O chaveiro está vazio">
          <p>Gere ou importe uma chave SSH, ou crie uma identidade para usar o mesmo login em vários hosts.</p>
        </Empty>
      )}
      {keys.length > 0 && (
        <section>
          <h2 className="section-title">Chaves</h2>
          <div className="cards">
            {keys.map((k) => (
              <KeyCard key={k.id} entry={k} />
            ))}
          </div>
        </section>
      )}
      {identities.length > 0 && (
        <section>
          <h2 className="section-title">Identidades</h2>
          <div className="cards">
            {identities.map((i) => (
              <IdentityCard key={i.id} identity={i} keyLabel={keys.find((k) => k.id === i.keyId)?.label} />
            ))}
          </div>
        </section>
      )}
    </>
  );
}

async function removeItem(what: string, label: string, fn: () => Promise<void>) {
  const ok = await dialogs.confirm(`Apagar ${what}`, `Apagar "${label}"? Não dá para desfazer.`, { danger: true, confirmLabel: "Apagar" });
  if (!ok) return;
  await fn().catch((e) => useUi.getState().notify(errorMessage(e), "error"));
  await useKeychain.getState().load();
}

function KeyCard({ entry: k }: { entry: KeyEntry }) {
  const { edit, notify } = useUi();
  const exportKey = async () => {
    const path = await save({ title: "Salvar a chave privada", defaultPath: `id_${k.label.replace(/[^\w-]+/g, "_")}` });
    if (!path) return;
    keychainApi.saveToDisk(k.id, path).then(
      () => notify("Chave privada e pública salvas."),
      (e) => notify(errorMessage(e), "error"),
    );
  };
  const items = (): MenuItem[] => [
    { label: "Instalar num host…", icon: "upload", onSelect: () => installKey(k.id, k.label) },
    {
      label: "Copiar chave pública",
      icon: "copy",
      onSelect: () => void navigator.clipboard.writeText(k.publicKey).then(() => notify("Chave pública copiada.")),
    },
    { label: "Salvar em arquivo…", icon: "download", onSelect: exportKey },
    { label: "Editar", icon: "edit", onSelect: () => edit({ type: "key", id: k.id }) },
    "separator",
    { label: "Apagar", icon: "trash", danger: true, onSelect: () => removeItem("chave", k.label, () => keychainApi.remove(k.id)) },
  ];
  return (
    <div className="card" onContextMenu={(e) => openMenu(e, items())}>
      <button className="card-main" onClick={() => edit({ type: "key", id: k.id })}>
        <IconAvatar icon="key" tone="accent" />
        <span className="two-lines">
          <strong>{k.label}</strong>
          <small className="mono">{k.fingerprint.replace("SHA256:", "").slice(0, 20)}…</small>
        </span>
        <span className="chips">
          <span className="chip">{algorithmName(k.algorithm)}</span>
          {k.hasPassphrase && <span className="chip">passphrase</span>}
          {k.certificate && <span className="chip">certificado</span>}
        </span>
      </button>
      <MoreButton label={`Opções de ${k.label}`} items={items} />
    </div>
  );
}

function IdentityCard({ identity: i, keyLabel }: { identity: Identity; keyLabel?: string }) {
  const edit = useUi((s) => s.edit);
  const login = i.keyId ? `chave ${keyLabel ?? "apagada"}` : i.hasPassword ? "senha guardada" : "pergunta a senha";
  const items = (): MenuItem[] => [
    { label: "Editar", icon: "edit", onSelect: () => edit({ type: "identity", id: i.id }) },
    "separator",
    {
      label: "Apagar",
      icon: "trash",
      danger: true,
      onSelect: () => removeItem("identidade", i.label, () => keychainApi.removeIdentity(i.id)),
    },
  ];
  return (
    <div className="card" onContextMenu={(e) => openMenu(e, items())}>
      <button className="card-main" onClick={() => edit({ type: "identity", id: i.id })}>
        <IconAvatar icon="user" />
        <span className="two-lines">
          <strong>{i.label}</strong>
          <small>
            {i.username} · {login}
          </small>
        </span>
      </button>
      <MoreButton label={`Opções de ${i.label}`} items={items} />
    </div>
  );
}
