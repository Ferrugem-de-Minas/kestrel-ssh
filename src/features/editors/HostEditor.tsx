import { tr } from "../../lib/i18n";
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
      proxy: proxy && { ...proxy, port: parsePort(proxyPort, tr("A porta do proxy", "The proxy port")) },
    };
    const saved = await save(
      host?.id ?? null,
      draft,
      secretChange(secret, keepSecret && hasSecret && !telnet),
      secretChange(proxySecret, !!proxy),
    );
    return host ? tr(`"${saved.label}" foi atualizado.`, `"${saved.label}" was updated.`) : tr(`"${saved.label}" foi adicionado.`, `"${saved.label}" was added.`);
  };

  return (
    <EditorForm
      title={host ? tr("Editar host", "Edit host") : tr("Novo host", "New host")}
      onSubmit={submit}
      extra={
        <button
          type="button"
          className={`icon-btn ${d.favorite ? "starred" : ""}`}
          aria-pressed={d.favorite}
          aria-label={tr("Favorito", "Favorite")}
          title={tr("Favorito", "Favorite")}
          onClick={() => set({ favorite: !d.favorite })}
        >
          <Icon name="star" size={15} filled={d.favorite} />
        </button>
      }
    >
      <Segmented
        label={tr("Protocolo", "Protocol")}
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
          {tr("Usa o programa mosh deste computador e do servidor. O login do terminal é feito pelo ssh do sistema; senha, chave do chaveiro e saltos salvos aqui valem só para os arquivos.", "Uses the mosh program on this computer and on the server. The terminal login goes through the system's ssh; the password, keychain key and jumps saved here only apply to files.")}
        </p>
      )}
      {telnet && <p className="hint">{tr("Telnet não cifra nada, nem a senha. Use só em rede confiável.", "Telnet doesn't encrypt anything, not even the password. Use it only on a trusted network.")}</p>}

      <div className="field-pair">
        <Field label={tr("Endereço", "Address")}>
          <input
            autoFocus={!host}
            value={d.hostname}
            placeholder={tr("servidor.exemplo.com", "server.example.com")}
            autoCapitalize="off"
            spellCheck={false}
            required
            onChange={(e) => set({ hostname: e.target.value })}
          />
        </Field>
        <Field label={tr("Porta", "Port")}>
          <input value={port} inputMode="numeric" onChange={(e) => setPort(e.target.value)} />
        </Field>
      </div>
      <Field label={tr("Nome", "Name")}>
        <input value={d.label} placeholder={tr("Opcional", "Optional")} onChange={(e) => set({ label: e.target.value })} />
      </Field>
      {!telnet && (
        <>
          <Field label={tr("Usuário", "Username")}>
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
              <Field label={auth.type === "password" ? tr("Senha", "Password") : tr("Passphrase da chave", "Key passphrase")}>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={secret}
                  disabled={!keepSecret}
                  placeholder={host?.hasSavedSecret ? tr("Guardada. Digite para trocar", "Saved. Type to replace it") : tr("Vazio: perguntar ao conectar", "Empty: ask when connecting")}
                  onChange={(e) => setSecret(e.target.value)}
                />
              </Field>
              <label className="check">
                <input type="checkbox" checked={keepSecret} onChange={(e) => setKeepSecret(e.target.checked)} />
                {tr("Guardar no cofre do sistema", "Save in the system vault")}
              </label>
            </>
          )}
        </>
      )}
      <hr />
      <Field label={tr("Grupo", "Group")} hint={tr("Use / para subgrupos: Produção/Web", "Use / for subgroups: Production/Web")}>
        <input value={d.group ?? ""} placeholder={tr("Nenhum", "None")} list="group-paths" onChange={(e) => set({ group: e.target.value || null })} />
        <datalist id="group-paths">
          {allGroupPaths(hosts, groups).map((g) => (
            <option key={g} value={g} />
          ))}
        </datalist>
      </Field>
      <Field label={tr("Etiquetas", "Tags")}>
        <TagInput value={d.tags} onChange={(tags) => set({ tags })} known={[...new Set(hosts.flatMap((h) => h.tags))]} />
      </Field>

      <div className="sections">
        {!telnet && (
          <>
            <Section
              title={tr("Saltos", "Jumps")}
              open={d.jumpHostIds.length > 0}
              summary={d.jumpHostIds.length ? plural(d.jumpHostIds.length, tr("servidor", "server"), tr("servidores", "servers")) : null}
            >
              <JumpFields value={d.jumpHostIds} onChange={(jumpHostIds) => set({ jumpHostIds })} self={host?.id} />
            </Section>
            <Section title="Proxy" open={!!proxy} summary={proxy?.host}>
              <Field label={tr("Tipo", "Type")}>
                <Select
                  value={proxy?.kind ?? ""}
                  empty={tr("Sem proxy", "No proxy")}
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
                    <Field label={tr("Endereço", "Address")}>
                      <input value={proxy.host} spellCheck={false} onChange={(e) => setProxy({ host: e.target.value })} />
                    </Field>
                    <Field label={tr("Porta", "Port")}>
                      <input value={proxyPort} inputMode="numeric" onChange={(e) => setProxyPort(e.target.value)} />
                    </Field>
                  </div>
                  <Field label={tr("Usuário do proxy", "Proxy username")}>
                    <input value={proxy.username ?? ""} placeholder={tr("Opcional", "Optional")} spellCheck={false} onChange={(e) => setProxy({ username: e.target.value || null })} />
                  </Field>
                  {proxy.username && (
                    <Field label={tr("Senha do proxy", "Proxy password")}>
                      <input
                        type="password"
                        autoComplete="new-password"
                        value={proxySecret}
                        placeholder={host?.proxy?.username ? tr("Digite para trocar", "Type to replace it") : ""}
                        onChange={(e) => setProxySecret(e.target.value)}
                      />
                    </Field>
                  )}
                </>
              )}
            </Section>
            <Section
              title={tr("Ao conectar", "On connect")}
              open={!!d.startupSnippetId || d.agentForwarding || d.env.length > 0}
              summary={d.agentForwarding ? tr("agente encaminhado", "agent forwarded") : null}
            >
              <StartupField value={d.startupSnippetId} onChange={(startupSnippetId) => set({ startupSnippetId })} />
              <Toggle
                label={tr("Encaminhar o ssh-agent", "Forward the ssh-agent")}
                hint={tr("Quem administra o servidor pode usar suas chaves enquanto você estiver conectado. Ligue só em servidores de confiança.", "Whoever administers the server can use your keys while you are connected. Turn it on only for servers you trust.")}
                checked={d.agentForwarding}
                onChange={(agentForwarding) => set({ agentForwarding })}
              />
              <EnvFields value={d.env} onChange={(env) => set({ env })} />
            </Section>
          </>
        )}
        <Section title={tr("Aparência e notas", "Appearance and notes")} open={!!(d.theme || d.color || d.notes)}>
          <ThemeField value={d.theme} onChange={(theme) => set({ theme })} />
          <div className="field">
            <span className="field-label">{tr("Cor", "Color")}</span>
            <div className="swatches" role="radiogroup" aria-label={tr("Cor", "Color")}>
              <button type="button" role="radio" aria-checked={!d.color} className="swatch auto" aria-label={tr("Automática", "Automatic")} title={tr("Automática", "Automatic")} onClick={() => set({ color: null })} />
              {hostPalette.map((c) => (
                <button key={c} type="button" role="radio" aria-checked={d.color === c} className="swatch" aria-label={c} style={{ background: c }} onClick={() => set({ color: c })} />
              ))}
            </div>
          </div>
          <Field label={tr("Notas", "Notes")}>
            <textarea className="prose" rows={4} value={d.notes ?? ""} onChange={(e) => set({ notes: e.target.value || null })} />
          </Field>
        </Section>
      </div>
    </EditorForm>
  );
}
