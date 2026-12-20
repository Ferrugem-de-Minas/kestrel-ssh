import { tr } from "../../lib/i18n";
import { useState } from "react";
import { keychainApi } from "../../api/keychain";
import type { KeyKind } from "../../api/types";
import { Field, Segmented, Select } from "../../components/fields";
import { useKeychain } from "../../state/vaultStores";
import { EditorForm } from "./EditorForm";
import { FileInput, secretChange } from "./shared";

const kinds: { value: KeyKind; label: string }[] = [
  { value: "ed25519", label: tr("Ed25519 (recomendada)", "Ed25519 (recommended)") },
  { value: "ecdsaP256", label: "ECDSA P-256" },
  { value: "ecdsaP384", label: "ECDSA P-384" },
  { value: "ecdsaP521", label: "ECDSA P-521" },
  { value: "rsa4096", label: tr("RSA 4096 (servidores antigos)", "RSA 4096 (old servers)") },
  { value: "rsa2048", label: "RSA 2048" },
];

const reload = () => useKeychain.getState().load();

function Passphrase(p: { value: string; onChange: (v: string) => void; save: boolean; onSave: (v: boolean) => void; hint: string }) {
  return (
    <>
      <Field label="Passphrase" hint={p.hint}>
        <input type="password" autoComplete="new-password" value={p.value} onChange={(e) => p.onChange(e.target.value)} />
      </Field>
      {p.value && (
        <label className="check">
          <input type="checkbox" checked={p.save} onChange={(e) => p.onSave(e.target.checked)} />
          {tr("Guardar a passphrase no cofre do sistema", "Save the passphrase in the system vault")}
        </label>
      )}
    </>
  );
}

export function KeyGenerator() {
  const [label, setLabel] = useState("");
  const [kind, setKind] = useState<KeyKind>("ed25519");
  const [pass, setPass] = useState("");
  const [save, setSave] = useState(true);
  const submit = async () => {
    const k = await keychainApi.generate(label, kind, pass, save);
    await reload();
    return tr(`Chave "${k.label}" gerada. Instale-a num host para começar a usar.`, `Key "${k.label}" generated. Install it on a host to start using it.`);
  };
  return (
    <EditorForm title={tr("Gerar chave", "Generate key")} submitLabel={tr("Gerar", "Generate")} onSubmit={submit}>
      <Field label={tr("Nome", "Name")}>
        <input autoFocus required value={label} placeholder={tr("ex.: notebook", "e.g. laptop")} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label={tr("Tipo", "Type")}>
        <Select value={kind} onChange={(v) => setKind(v as KeyKind)} options={kinds} />
      </Field>
      <Passphrase value={pass} onChange={setPass} save={save} onSave={setSave} hint={tr("Opcional. Protege a chave se ela for copiada do cofre.", "Optional. Protects the key if it is copied out of the vault.")} />
    </EditorForm>
  );
}

export function KeyImporter() {
  const [source, setSource] = useState<"file" | "text">("file");
  const [label, setLabel] = useState("");
  const [path, setPath] = useState("");
  const [pem, setPem] = useState("");
  const [pass, setPass] = useState("");
  const [save, setSave] = useState(true);
  const submit = async () => {
    const from = source === "file" ? { path } : { pem };
    const k = await keychainApi.import({ label, ...from, passphrase: pass, savePassphrase: save });
    await reload();
    return tr(`Chave "${k.label}" importada.`, `Key "${k.label}" imported.`);
  };
  return (
    <EditorForm title={tr("Importar chave", "Import key")} submitLabel={tr("Importar", "Import")} onSubmit={submit}>
      <Segmented
        label={tr("Origem", "Source")}
        value={source}
        onChange={setSource}
        options={[
          { value: "file", label: tr("Arquivo", "File"), icon: "file" },
          { value: "text", label: tr("Colar texto", "Paste text"), icon: "copy" },
        ]}
      />
      {source === "file" ? (
        <Field label={tr("Chave privada", "Private key")} hint={tr("OpenSSH, PEM ou PuTTY (.ppk)", "OpenSSH, PEM or PuTTY (.ppk)")}>
          <FileInput value={path} onChange={setPath} placeholder="~/.ssh/id_ed25519" title={tr("Escolha a chave privada", "Choose the private key")} />
        </Field>
      ) : (
        <Field label={tr("Chave privada", "Private key")}>
          <textarea rows={8} value={pem} spellCheck={false} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" onChange={(e) => setPem(e.target.value)} />
        </Field>
      )}
      <Field label={tr("Nome", "Name")}>
        <input value={label} placeholder={tr("Vazio: usa o comentário da chave", "Empty: uses the key's comment")} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Passphrase value={pass} onChange={setPass} save={save} onSave={setSave} hint={tr("Só se a chave tiver uma.", "Only if the key has one.")} />
    </EditorForm>
  );
}

export function KeyEditor({ id }: { id: string }) {
  const key = useKeychain((s) => s.keys.find((k) => k.id === id));
  const [label, setLabel] = useState(key?.label ?? "");
  const [certificate, setCertificate] = useState(key?.certificate ?? "");
  if (!key) return null;
  const submit = async () => {
    await keychainApi.update(id, label, certificate || null);
    await reload();
    return tr("Chave atualizada.", "Key updated.");
  };
  return (
    <EditorForm title={tr("Editar chave", "Edit key")} onSubmit={submit}>
      <Field label={tr("Nome", "Name")}>
        <input autoFocus required value={label} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label={tr("Chave pública", "Public key")}>
        <textarea rows={4} readOnly value={key.publicKey} onFocus={(e) => e.target.select()} />
      </Field>
      <Field label={tr("Certificado", "Certificate")} hint={tr("Opcional. O conteúdo do arquivo -cert.pub assinado pela sua autoridade SSH.", "Optional. The contents of the -cert.pub file signed by your SSH authority.")}>
        <textarea rows={5} value={certificate} spellCheck={false} placeholder="ssh-ed25519-cert-v01@openssh.com AAAA…" onChange={(e) => setCertificate(e.target.value)} />
      </Field>
    </EditorForm>
  );
}

export function IdentityEditor({ id }: { id?: string }) {
  const { keys, identities } = useKeychain();
  const identity = identities.find((i) => i.id === id);
  const [label, setLabel] = useState(identity?.label ?? "");
  const [username, setUsername] = useState(identity?.username ?? "");
  const [keyId, setKeyId] = useState(identity?.keyId ?? "");
  const [password, setPassword] = useState("");
  const submit = async () => {
    // Com chave, a senha não é usada: não deixa uma esquecida no cofre.
    const change = secretChange(password, !keyId);
    const saved = await keychainApi.saveIdentity(id ?? null, { label, username, keyId: keyId || null }, change);
    await reload();
    return tr(`Identidade "${saved.label}" salva.`, `Identity "${saved.label}" saved.`);
  };
  return (
    <EditorForm title={identity ? tr("Editar identidade", "Edit identity") : tr("Nova identidade", "New identity")} onSubmit={submit}>
      <p className="hint">{tr("Um usuário com senha ou chave para usar em vários hosts. Trocar a senha aqui vale para todos eles.", "A username with a password or key to use on several hosts. Changing the password here applies to all of them.")}</p>
      <Field label={tr("Usuário", "Username")}>
        <input autoFocus required value={username} spellCheck={false} autoCapitalize="off" onChange={(e) => setUsername(e.target.value)} />
      </Field>
      <Field label={tr("Nome", "Name")}>
        <input value={label} placeholder={tr("Opcional", "Optional")} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label={tr("Entrar com", "Log in with")}>
        <Select value={keyId} empty={tr("Senha", "Password")} onChange={setKeyId} options={keys.map((k) => ({ value: k.id, label: tr(`Chave ${k.label}`, `Key ${k.label}`) }))} />
      </Field>
      {!keyId && (
        <Field label={tr("Senha", "Password")}>
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            placeholder={identity?.hasPassword ? tr("Guardada. Digite para trocar", "Saved. Type to replace it") : tr("Vazio: perguntar ao conectar", "Empty: ask when connecting")}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      )}
    </EditorForm>
  );
}
