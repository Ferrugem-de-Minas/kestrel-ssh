import { useState } from "react";
import type { AuthMethod, HostDraft, Protocol, Proxy } from "../../api/types";
import { Field, Section, Segmented, Select, TagInput, Toggle } from "../../components/fields";
import { Icon } from "../../components/Icon";
import { plural } from "../../lib/format";
import { hostPalette } from "../../lib/hostColor";
import { allGroupPaths, emptyOptions, findHost, inherited, toDraft, useHosts } from "../../state/hostsStore";
import { useKeychain } from "../../state/vaultStores";
import { EditorForm } from "./EditorForm";
import { AuthFields, EnvFields, JumpFields, parsePort, secretChange, StartupField, ThemeField } from "./shared";

const defaultPort: Record<Protocol, string> = { ssh: "22", mosh: "22", telnet: "23" };
const authTypes: AuthMethod["type"][] = ["password", "storedKey", "identity", "privateKey", "agent", "interactive"];

export function HostEditor({ id, group = null }: { id?: string; group?: string | null }) {
  const host = findHost(id);
  const { hosts, groups, save } = useHosts();
  const identities = useKeychain((s) => s.identities);
  const [d, setDraft] = useState<HostDraft>(() =>
    host
      ? toDraft(host)
      : {
          ...emptyOptions,
          label: "",
          hostname: "",
          port: 22,
          username: "",
          auth: { type: inherited(groups, group, "auth") ? "inherit" : "password" },
          group,
        },
  );
  const set = (patch: Partial<HostDraft>) => setDraft((x) => ({ ...x, ...patch }));
  const [port, setPort] = useState(String(d.port));
  const [secret, setSecret] = useState("");
  const [keepSecret, setKeepSecret] = useState(host ? host.hasSavedSecret : true);
  const [proxyPort, setProxyPort] = useState(String(d.proxy?.port ?? 1080));
  const [proxySecret, setProxySecret] = useState("");

  const { auth, proxy } = d;
  const telnet = d.protocol === "telnet";
  const hasSecret = auth.type === "password" || auth.type === "privateKey";
  const identity = auth.type === "identity" ? identities.find((i) => i.id === auth.identityId) : undefined;
  const inheritedUser = identity?.username ?? inherited(groups, d.group, "username");
  const setProxy = (patch: Partial<Proxy>) =>
    set({ proxy: { ...(proxy ?? { kind: "socks5", host: "", port: 1080, username: null }), ...patch } });

  const submit = async () => {
    const draft: HostDraft = {
      ...d,
      port: parsePort(port),
      proxy: proxy && { ...proxy, port: parsePort(proxyPort, "A porta do proxy") },
    };
    const saved = await save(
      host?.id ?? null,
      draft,
      secretChange(secret, keepSecret && hasSecret && !telnet),
      secretChange(proxySecret, !!proxy),
    );
    return host ? `"${saved.label}" foi atualizado.` : `"${saved.label}" foi adicionado.`;
  };

  return (
    <EditorForm
      title={host ? "Editar host" : "Novo host"}
      onSubmit={submit}
      extra={
        <button
          type="button"
          className={`icon-btn ${d.favorite ? "starred" : ""}`}
          aria-pressed={d.favorite}
          aria-label="Favorito"
          title="Favorito"
          onClick={() => set({ favorite: !d.favorite })}
        >
          <Icon name="star" size={15} filled={d.favorite} />
        </button>
      }
    >
      <Segmented
        label="Protocolo"
        value={d.protocol}
        onChange={(protocol) => {
          if (port === defaultPort[d.protocol]) setPort(defaultPort[protocol]);
          set({ protocol });
        }}
        options={[
          { value: "ssh", label: "SSH" },
          { value: "mosh", label: "Mosh" },
          { value: "telnet", label: "Telnet" },
        ]}
      />
      {d.protocol === "mosh" && (
        <p className="hint">
          Usa o programa mosh deste computador e do servidor. O login do terminal é feito pelo ssh do sistema; senha, chave
          do chaveiro e saltos salvos aqui valem só para os arquivos.
        </p>
      )}
      {telnet && <p className="hint">Telnet não cifra nada, nem a senha. Use só em rede confiável.</p>}

      <div className="field-pair">
        <Field label="Endereço">
          <input
            autoFocus={!host}
            value={d.hostname}
            placeholder="servidor.exemplo.com"
            autoCapitalize="off"
            spellCheck={false}
            required
            onChange={(e) => set({ hostname: e.target.value })}
          />
        </Field>
        <Field label="Porta">
          <input value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value)} />
        </Field>
      </div>
      <Field label="Nome">
        <input value={d.label} placeholder="Opcional" onChange={(e) => set({ label: e.target.value })} />
      </Field>
      {!telnet && (
        <>
          <Field label="Usuário">
            <input
              value={d.username}
              placeholder={inheritedUser ? `${inheritedUser} (herdado)` : "root"}
              autoCapitalize="off"
              spellCheck={false}
              onChange={(e) => set({ username: e.target.value })}
            />
          </Field>
          <AuthFields value={auth} onChange={(a) => a && set({ auth: a })} types={d.group ? [...authTypes, "inherit"] : authTypes} />
          {hasSecret && (
            <>
              <Field label={auth.type === "password" ? "Senha" : "Passphrase da chave"}>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  disabled={!keepSecret}
                  placeholder={host?.hasSavedSecret ? "Guardada. Digite para trocar" : "Vazio: perguntar ao conectar"}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </Field>
              <label className="check">
                <input type="checkbox" checked={keepSecret} onChange={(e) => setKeepSecret(e.target.checked)} />
                Guardar no cofre do sistema
              </label>
            </>
          )}
        </>
      )}
      <hr />
      <Field label="Grupo" hint="Use / para subgrupos: Produção/Web">
        <input value={d.group ?? ""} placeholder="Nenhum" list="group-paths" onChange={(e) => set({ group: e.target.value || null })} />
        <datalist id="group-paths">
          {allGroupPaths(hosts, groups).map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </Field>
      <Field label="Etiquetas">
        <TagInput value={d.tags} onChange={(tags) => set({ tags })} known={[...new Set(hosts.flatMap((h) => h.tags))]} />
      </Field>

      <div className="sections">
        {!telnet && (
          <>
            <Section
              title="Saltos"
              open={d.jumpHostIds.length > 0}
              summary={d.jumpHostIds.length ? plural(d.jumpHostIds.length, "servidor", "servidores") : null}
            >
              <JumpFields value={d.jumpHostIds} onChange={(jumpHostIds) => set({ jumpHostIds })} self={host?.id} />
            </Section>
            <Section title="Proxy" open={!!proxy} summary={proxy?.host}>
              <Field label="Tipo">
                <Select
                  value={proxy?.kind ?? ""}
                  empty="Sem proxy"
                  onChange={(kind) => (kind ? setProxy({ kind: kind as Proxy["kind"] }) : set({ proxy: null }))}
                  options={[
                    { value: "socks5", label: "SOCKS5" },
                    { value: "http", label: "HTTP CONNECT" },
                  ]}
                />
              </Field>
              {proxy && (
                <>
                  <div className="field-pair">
                    <Field label="Endereço">
                      <input value={proxy.host} spellCheck={false} onChange={(e) => setProxy({ host: e.target.value })} />
                    </Field>
                    <Field label="Porta">
                      <input value={proxyPort} inputMode="numeric" onChange={(e) => setProxyPort(e.target.value)} />
                    </Field>
                  </div>
                  <Field label="Usuário do proxy">
                    <input value={proxy.username ?? ""} placeholder="Opcional" spellCheck={false} onChange={(e) => setProxy({ username: e.target.value || null })} />
                  </Field>
                  {proxy.username && (
                    <Field label="Senha do proxy">
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={proxySecret}
                        placeholder={host?.proxy?.username ? "Digite para trocar" : ""}
                        onChange={(e) => setProxySecret(e.target.value)}
                      />
                    </Field>
                  )}
                </>
              )}
            </Section>
            <Section
              title="Ao conectar"
              open={!!d.startupSnippetId || d.agentForwarding || d.env.length > 0}
              summary={d.agentForwarding ? "agente encaminhado" : null}
            >
              <StartupField value={d.startupSnippetId} onChange={(startupSnippetId) => set({ startupSnippetId })} />
              <Toggle
                label="Encaminhar o ssh-agent"
                hint="Quem administra o servidor pode usar suas chaves enquanto você estiver conectado. Ligue só em servidores de confiança."
                checked={d.agentForwarding}
                onChange={(agentForwarding) => set({ agentForwarding })}
              />
              <EnvFields value={d.env} onChange={(env) => set({ env })} />
            </Section>
          </>
        )}
        <Section title="Aparência e notas" open={!!(d.theme || d.color || d.notes)}>
          <ThemeField value={d.theme} onChange={(theme) => set({ theme })} />
          <div className="field">
            <span className="field-label">Cor</span>
            <div className="swatches" role="radiogroup" aria-label="Cor">
              <button type="button" role="radio" aria-checked={!d.color} className="swatch auto" aria-label="Automática" title="Automática" onClick={() => set({ color: null })} />
              {hostPalette.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={d.color === c} className="swatch" aria-label={c} style={{ background: c }} onClick={() => set({ color: c })} />
              ))}
            </div>
          </div>
          <Field label="Notas">
            <textarea className="prose" rows={4} value={d.notes ?? ""} onChange={(e) => set({ notes: e.target.value || null })} />
          </Field>
        </Section>
      </div>
    </EditorForm>
  );
}
