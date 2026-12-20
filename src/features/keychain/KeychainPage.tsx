import { tr } from "../../lib/i18n";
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
      <PageHeader title={tr("Chaveiro", "Keychain")} hint={tr("Chaves privadas e senhas ficam no cofre do sistema, fora dos arquivos do app.", "Private keys and passwords stay in the system vault, outside the app's files.")}>
        <button onClick={() => edit({ type: "identity" })}>
          <Icon name="user" size={15} />{tr(" Nova identidade", " New identity")}
        </button>
        <button onClick={() => edit({ type: "keyImport" })}>
          <Icon name="import" size={15} />{tr(" Importar chave", " Import key")}
        </button>
        <button className="primary" onClick={() => edit({ type: "keyGenerate" })}>
          <Icon name="plus" size={15} />{tr(" Gerar chave", " Generate key")}
        </button>
      </PageHeader>
      {keys.length + identities.length === 0 && (
        <Empty icon="key" title={tr("O chaveiro está vazio", "The keychain is empty")}>
          <p>{tr("Gere ou importe uma chave SSH, ou crie uma identidade para usar o mesmo login em vários hosts.", "Generate or import an SSH key, or create an identity to use the same login on several hosts.")}</p>
        </Empty>
      )}
      {keys.length > 0 && (
        <section>
          <h2 className="section-title">{tr("Chaves", "Keys")}</h2>
          <div className="cards">
            {keys.map((k) => (
              <KeyCard key={k.id} entry={k} />
            ))}
          </div>
        </section>
      )}
      {identities.length > 0 && (
        <section>
          <h2 className="section-title">{tr("Identidades", "Identities")}</h2>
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
  const ok = await dialogs.confirm(tr(`Apagar ${what}`, `Delete ${what}`), tr(`Apagar "${label}"? Não dá para desfazer.`, `Delete "${label}"? This can't be undone.`), { danger: true, confirmLabel: tr("Apagar", "Delete") });
  if (!ok) return;
  await fn().catch((e) => useUi.getState().notify(errorMessage(e), "error"));
  await useKeychain.getState().load();
}

function KeyCard({ entry: k }: { entry: KeyEntry }) {
  const { edit, notify } = useUi();
  const exportKey = async () => {
    const path = await save({ title: tr("Salvar a chave privada", "Save the private key"), defaultPath: `id_${k.label.replace(/[^\w-]+/g, "_")}` });
    if (!path) return;
    keychainApi.saveToDisk(k.id, path).then(
      () => notify(tr("Chave privada e pública salvas.", "Private and public keys saved.")),
      (e) => notify(errorMessage(e), "error"),
    );
  };
  const items = (): MenuItem[] => [
    { label: tr("Instalar num host…", "Install on a host…"), icon: "upload", onSelect: () => installKey(k.id, k.label) },
    {
      label: tr("Copiar chave pública", "Copy public key"),
      icon: "copy",
      onSelect: () => void navigator.clipboard.writeText(k.publicKey).then(() => notify(tr("Chave pública copiada.", "Public key copied."))),
    },
    { label: tr("Salvar em arquivo…", "Save to file…"), icon: "download", onSelect: exportKey },
    { label: tr("Editar", "Edit"), icon: "edit", onSelect: () => edit({ type: "key", id: k.id }) },
    "separator",
    { label: tr("Apagar", "Delete"), icon: "trash", danger: true, onSelect: () => removeItem(tr("chave", "key"), k.label, () => keychainApi.remove(k.id)) },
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
          {k.certificate && <span className="chip">{tr("certificado", "certificate")}</span>}
        </span>
      </button>
      <MoreButton label={tr(`Opções de ${k.label}`, `Options for ${k.label}`)} items={items} />
    </div>
  );
}

function IdentityCard({ identity: i, keyLabel }: { identity: Identity; keyLabel?: string }) {
  const edit = useUi((s) => s.edit);
  const login = i.keyId ? tr(`chave ${keyLabel ?? "apagada"}`, `key ${keyLabel ?? "deleted"}`) : i.hasPassword ? tr("senha guardada", "password saved") : tr("pergunta a senha", "asks for the password");
  const items = (): MenuItem[] => [
    { label: tr("Editar", "Edit"), icon: "edit", onSelect: () => edit({ type: "identity", id: i.id }) },
    "separator",
    {
      label: tr("Apagar", "Delete"),
      icon: "trash",
      danger: true,
      onSelect: () => removeItem(tr("identidade", "identity"), i.label, () => keychainApi.removeIdentity(i.id)),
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
      <MoreButton label={tr(`Opções de ${i.label}`, `Options for ${i.label}`)} items={items} />
    </div>
  );
}
