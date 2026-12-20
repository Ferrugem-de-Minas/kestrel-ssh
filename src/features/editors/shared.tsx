import { open } from "@tauri-apps/plugin-dialog";
import type { AuthMethod, EnvVar } from "../../api/types";
import { Field, Select } from "../../components/fields";
import { Icon } from "../../components/Icon";
import { terminalThemes } from "../../lib/terminalThemes";
import { useHosts } from "../../state/hostsStore";
import { useUi } from "../../state/uiStore";
import { useKeychain, useSnippets } from "../../state/vaultStores";

const authLabels: Record<AuthMethod["type"], string> = {
  password: "Senha",
  storedKey: "Chave do chaveiro",
  identity: "Identidade",
  privateKey: "Arquivo de chave",
  agent: "ssh-agent deste computador",
  interactive: "Perguntar a cada conexão",
  inherit: "A mesma do grupo",
};

interface AuthProps {
  value: AuthMethod | null;
  onChange: (a: AuthMethod | null) => void;
  types: AuthMethod["type"][];
  /** Rótulo para "nenhuma"; sem ele, a escolha é obrigatória. */
  empty?: string;
}

/** O tipo e o complemento dele (qual chave, qual identidade, qual arquivo). */
export function AuthFields({ value, onChange, types, empty }: AuthProps) {
  const { keys, identities } = useKeychain();
  const change = (type: string) => {
    if (!type) onChange(null);
    else if (type === "privateKey") onChange({ type, keyPath: "" });
    else if (type === "storedKey") onChange({ type, keyId: keys[0]?.id ?? "" });
    else if (type === "identity") onChange({ type, identityId: identities[0]?.id ?? "" });
    else onChange({ type } as AuthMethod);
  };
  const toKeychain = (what: string) => (
    <p className="hint">
      O chaveiro ainda não tem {what}.{" "}
      <button type="button" className="link" onClick={() => useUi.getState().go("keychain")}>
        Abrir o chaveiro
      </button>
    </p>
  );

  return (
    <>
      <Field label="Autenticação">
        <Select value={value?.type ?? ""} onChange={change} empty={empty} options={types.map((t) => ({ value: t, label: authLabels[t] }))} />
      </Field>
      {value?.type === "storedKey" &&
        (keys.length === 0 ? (
          toKeychain("chaves")
        ) : (
          <Field label="Chave">
            <Select
              value={value.keyId}
              onChange={(keyId) => onChange({ type: "storedKey", keyId })}
              options={keys.map((k) => ({ value: k.id, label: k.label }))}
            />
          </Field>
        ))}
      {value?.type === "identity" &&
        (identities.length === 0 ? (
          toKeychain("identidades")
        ) : (
          <Field label="Identidade">
            <Select
              value={value.identityId}
              onChange={(identityId) => onChange({ type: "identity", identityId })}
              options={identities.map((i) => ({ value: i.id, label: `${i.label} (${i.username})` }))}
            />
          </Field>
        ))}
      {value?.type === "privateKey" && (
        <Field label="Caminho da chave">
          <FileInput
            value={value.keyPath}
            placeholder="~/.ssh/id_ed25519"
            title="Escolha a chave privada"
            onChange={(keyPath) => onChange({ type: "privateKey", keyPath })}
          />
        </Field>
      )}
    </>
  );
}

export function FileInput(p: { value: string; onChange: (v: string) => void; placeholder: string; title: string }) {
  const pick = async () => {
    const file = await open({ multiple: false, directory: false, title: p.title });
    if (typeof file === "string") p.onChange(file);
  };
  return (
    <span className="input-row">
      <input value={p.value} placeholder={p.placeholder} spellCheck={false} onChange={(e) => p.onChange(e.target.value)} />
      <button type="button" onClick={pick}>
        Escolher…
      </button>
    </span>
  );
}

/** Servidores atravessados, em ordem. */
export function JumpFields({ value, onChange, self }: { value: string[]; onChange: (v: string[]) => void; self?: string }) {
  const hosts = useHosts((s) => s.hosts);
  const usable = hosts.filter((h) => h.id !== self && h.protocol !== "telnet" && !value.includes(h.id));
  const label = (id: string) => hosts.find((h) => h.id === id)?.label ?? "host apagado";
  return (
    <>
      {value.length > 0 && (
        <ol className="route">
          <li>Este computador</li>
          {value.map((id) => (
            <li key={id}>
              <strong>{label(id)}</strong>
              <button type="button" className="icon-btn" aria-label={`Tirar ${label(id)}`} onClick={() => onChange(value.filter((x) => x !== id))}>
                <Icon name="x" size={12} />
              </button>
            </li>
          ))}
          <li>Destino</li>
        </ol>
      )}
      <Field label={value.length ? "Acrescentar um salto" : "Passar por"}>
        <Select
          value=""
          empty={value.length ? "Escolher…" : "Conexão direta"}
          onChange={(id) => id && onChange([...value, id])}
          options={usable.map((h) => ({ value: h.id, label: h.label }))}
        />
      </Field>
    </>
  );
}

export function EnvFields({ value, onChange }: { value: EnvVar[]; onChange: (v: EnvVar[]) => void }) {
  const set = (i: number, patch: Partial<EnvVar>) => onChange(value.map((e, x) => (x === i ? { ...e, ...patch } : e)));
  return (
    <>
      {value.map((e, i) => (
        <span key={i} className="input-row">
          <input value={e.name} placeholder="NOME" aria-label="Nome da variável" spellCheck={false} onChange={(ev) => set(i, { name: ev.target.value })} />
          <input value={e.value} placeholder="valor" aria-label="Valor" spellCheck={false} onChange={(ev) => set(i, { value: ev.target.value })} />
          <button type="button" className="icon-btn" aria-label="Tirar variável" onClick={() => onChange(value.filter((_, x) => x !== i))}>
            <Icon name="x" size={13} />
          </button>
        </span>
      ))}
      <button type="button" className="small self-start" onClick={() => onChange([...value, { name: "", value: "" }])}>
        <Icon name="plus" size={13} /> Variável de ambiente
      </button>
      {value.length > 0 && <p className="hint">O servidor só aceita os nomes liberados em AcceptEnv, no sshd_config dele.</p>}
    </>
  );
}

export function ThemeField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  return (
    <Field label="Tema do terminal">
      <Select value={value ?? ""} empty="O das preferências" onChange={(v) => onChange(v || null)} options={terminalThemes.map((t) => ({ value: t.id, label: t.name }))} />
    </Field>
  );
}

export function StartupField({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const snippets = useSnippets((s) => s.snippets);
  return (
    <Field label="Snippet ao conectar">
      <Select
        value={value ?? ""}
        empty="Nenhum"
        onChange={(v) => onChange(v || null)}
        // Um snippet com variáveis precisaria perguntar algo antes de rodar.
        options={snippets.filter((s) => !s.command.includes("{{")).map((s) => ({ value: s.id, label: s.name }))}
      />
    </Field>
  );
}

/** Senha nova: guardar, manter a atual ou apagar. */
export function secretChange(typed: string, save: boolean) {
  if (!save) return { action: "clear" } as const;
  return typed ? ({ action: "set", value: typed } as const) : ({ action: "keep" } as const);
}

export function parsePort(text: string, what = "A porta"): number {
  const n = Number(text);
  if (!Number.isInteger(n) || n < 1 || n > 65535) throw new Error(`${what} precisa ser um número entre 1 e 65535.`);
  return n;
}
