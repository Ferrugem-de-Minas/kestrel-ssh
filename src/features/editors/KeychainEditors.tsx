import { useState } from "react";
import { keychainApi } from "../../api/keychain";
import type { KeyKind } from "../../api/types";
import { Field, Segmented, Select } from "../../components/fields";
import { useKeychain } from "../../state/vaultStores";
import { EditorForm } from "./EditorForm";
import { FileInput, secretChange } from "./shared";

const kinds: { value: KeyKind; label: string }[] = [
  { value: "ed25519", label: "Ed25519 (recomendada)" },
  { value: "ecdsaP256", label: "ECDSA P-256" },
  { value: "ecdsaP384", label: "ECDSA P-384" },
  { value: "ecdsaP521", label: "ECDSA P-521" },
  { value: "rsa4096", label: "RSA 4096 (servidores antigos)" },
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
          Guardar a passphrase no cofre do sistema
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
    return `Chave "${k.label}" gerada. Instale-a num host para começar a usar.`;
  };
  return (
    <EditorForm title="Gerar chave" submitLabel="Gerar" onSubmit={submit}>
      <Field label="Nome">
        <input autoFocus required value={label} placeholder="ex.: notebook" onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label="Tipo">
        <Select value={kind} onChange={(v) => setKind(v as KeyKind)} options={kinds} />
      </Field>
      <Passphrase value={pass} onChange={setPass} save={save} onSave={setSave} hint="Opcional. Protege a chave se ela for copiada do cofre." />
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
    return `Chave "${k.label}" importada.`;
  };
  return (
    <EditorForm title="Importar chave" submitLabel="Importar" onSubmit={submit}>
      <Segmented
        label="Origem"
        value={source}
        onChange={setSource}
        options={[
          { value: "file", label: "Arquivo", icon: "file" },
          { value: "text", label: "Colar texto", icon: "copy" },
        ]}
      />
      {source === "file" ? (
        <Field label="Chave privada" hint="OpenSSH, PEM ou PuTTY (.ppk)">
          <FileInput value={path} onChange={setPath} placeholder="~/.ssh/id_ed25519" title="Escolha a chave privada" />
        </Field>
      ) : (
        <Field label="Chave privada">
          <textarea rows={8} value={pem} spellCheck={false} placeholder="-----BEGIN OPENSSH PRIVATE KEY-----" onChange={(e) => setPem(e.target.value)} />
        </Field>
      )}
      <Field label="Nome">
        <input value={label} placeholder="Vazio: usa o comentário da chave" onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Passphrase value={pass} onChange={setPass} save={save} onSave={setSave} hint="Só se a chave tiver uma." />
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
    return "Chave atualizada.";
  };
  return (
    <EditorForm title="Editar chave" onSubmit={submit}>
      <Field label="Nome">
        <input autoFocus required value={label} onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label="Chave pública">
        <textarea rows={4} readOnly value={key.publicKey} onFocus={(e) => e.target.select()} />
      </Field>
      <Field label="Certificado" hint="Opcional. O conteúdo do arquivo -cert.pub assinado pela sua autoridade SSH.">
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
    return `Identidade "${saved.label}" salva.`;
  };
  return (
    <EditorForm title={identity ? "Editar identidade" : "Nova identidade"} onSubmit={submit}>
      <p className="hint">Um usuário com senha ou chave para usar em vários hosts. Trocar a senha aqui vale para todos eles.</p>
      <Field label="Usuário">
        <input autoFocus required value={username} spellCheck={false} autoCapitalize="off" onChange={(e) => setUsername(e.target.value)} />
      </Field>
      <Field label="Nome">
        <input value={label} placeholder="Opcional" onChange={(e) => setLabel(e.target.value)} />
      </Field>
      <Field label="Entrar com">
        <Select value={keyId} empty="Senha" onChange={setKeyId} options={keys.map((k) => ({ value: k.id, label: `Chave ${k.label}` }))} />
      </Field>
      {!keyId && (
        <Field label="Senha">
          <input
            type="password"
            autoComplete="new-password"
            value={password}
            placeholder={identity?.hasPassword ? "Guardada. Digite para trocar" : "Vazio: perguntar ao conectar"}
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      )}
    </EditorForm>
  );
}
