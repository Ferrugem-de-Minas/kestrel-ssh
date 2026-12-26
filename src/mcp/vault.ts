import { keychainApi } from "../api/keychain";
import { knownHostsApi } from "../api/knownHosts";
import { snippetsApi } from "../api/snippets";
import { tunnelsApi } from "../api/tunnels";
import type { SecretChange, Tunnel, WorkspaceTemplate } from "../api/types";
import { backupApi, logsApi, workspacesApi } from "../api/vault";
import { decodeBase64 } from "../lib/base64";
import { matches } from "../lib/format";
import { tr } from "../lib/i18n";
import { snippetVars } from "../lib/snippetVars";
import { terminalThemes } from "../lib/terminalThemes";
import { openWorkspace, stopTunnel, withAnswers } from "../services/connectFlow";
import { openHostFiles } from "../state/filesStore";
import { useHosts } from "../state/hostsStore";
import { currentSettings, restoreSettings, useSettings, type Settings } from "../state/settingsStore";
import { paneHostId, useTabs } from "../state/tabsStore";
import { useUi, type VaultPage } from "../state/uiStore";
import { useKeychain, useSnippets, useTunnels, useWorkspaces } from "../state/vaultStores";
import { absolute, find, hideText, restore, show, type Handler } from "./bridge";
import { address, hostName, hostOf, identityOf, idOrNull, keyOf, snippetOf, tunnelOf, withDialogs, workspaceOf } from "./common";
import { authorize, MAX_PER_HOUR, revoke, use } from "./grants";
import { opened, tabOf } from "./terminals";

const keychain = () => useKeychain.getState().load();
const DELETE = tr("Apagar", "Delete");
const passphraseField = { key: "value", label: tr("Passphrase da chave", "Key passphrase"), secret: true };
const tunnelById = async (id: string) => (await tunnelsApi.list()).find((t) => t.id === id);
const snippetById = async (id: string) => (await snippetsApi.list()).find((s) => s.id === id);
const workspaceById = async (id: string) => (await workspacesApi.list()).find((w) => w.id === id);
const identityById = async (id: string) => (await keychainApi.identities()).find((i) => i.id === id);

const tunnelText = (t: Tunnel) => {
  const s = useTunnels.getState().statuses[t.id];
  const to = t.kind === "dynamic" ? "SOCKS" : `${t.targetHost}:${t.targetPort}`;
  return `${t.id} "${t.label}" ${t.kind} ${t.bindAddress}:${t.bindPort} → ${to} through ${hostName(t.hostId)}: ${s?.running ? `running, ${s.connections} connection(s)` : "stopped"}${s?.error ? ` (${s.error})` : ""}`;
};

/** O que a pessoa autoriza: o túnel e o host por onde ele passa, como estão agora. */
const tunnelConfig = async (t: Tunnel) => {
  await useHosts.getState().load();
  const { hosts, groups } = useHosts.getState();
  const jumps = (ids: string[]) => ids.map((id) => hosts.find((h) => h.id === id)).map((h) => h && [h.id, address(h), h.proxy]);
  const h = hosts.find((x) => x.id === t.hostId);
  // O grupo pode dar ao host o usuário e os saltos que ele não define.
  const above = groups.filter((g) => h?.group === g.path || h?.group?.startsWith(`${g.path}/`)).map((g) => [g.path, g.username, jumps(g.jumpHostIds)]);
  return [t.id, t.kind, t.bindAddress, t.bindPort, t.targetHost, t.targetPort, h && [h.id, address(h), h.proxy, jumps(h.jumpHostIds), above]];
};

const workspaceText = (w: WorkspaceTemplate) =>
  `${w.id} "${w.name}" layout ${w.layout}\n${w.panes.map((p) => `  ${hostName(p.hostId)}${p.title ? ` "${p.title}"` : ""}${p.command ? `: ${hideText(p.command)}` : ""}`).join("\n")}`;

const SETTINGS: Record<string, keyof Settings> = {
  app_theme: "appTheme",
  terminal_theme: "terminalTheme",
  font_family: "fontFamily",
  font_size: "fontSize",
  line_height: "lineHeight",
  cursor_style: "cursorStyle",
  cursor_blink: "cursorBlink",
  scrollback: "scrollback",
  copy_on_select: "copyOnSelect",
  right_click_pastes: "rightClickPastes",
  autocomplete: "autocomplete",
  record_sessions: "recordSessions",
  confirm_close: "confirmClose",
  host_view: "hostView",
  host_sort: "hostSort",
  show_hidden_files: "showHiddenFiles",
};

/** A gravação traz as cores e os movimentos do cursor: só o texto interessa. */
const plain = (text: string) =>
  text
    .replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, "")
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[()][A-Z0-9]|\x1b[=>78]/g, "")
    .replace(/[^\n]\x08/g, "")
    .replace(/\r+\n/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f]/g, "");

export const vaultTools: Record<string, Handler> = {
  // ---------- chaves e identidades ----------
  list_keys: async () => {
    await keychain();
    const { keys, identities } = useKeychain.getState();
    return `Keys:\n${keys.map((k) => show({ id: k.id, label: k.label, algorithm: k.algorithm, fingerprint: k.fingerprint, public: k.publicKey, certificate: k.certificate, protected_by_passphrase: k.hasPassphrase })).join("\n") || "none"}\n\nIdentities:\n${
      identities.map((i) => show({ id: i.id, label: i.label, username: i.username, key: keys.find((k) => k.id === i.keyId)?.label, saved_login: i.hasPassword })).join("\n") || "none"
    }`;
  },

  generate_key: async (a, call) => {
    const typed = a.type_passphrase ? (await call.ask(tr(`Passphrase para a chave "${a.label}"`, `Passphrase for the key "${a.label}"`), [], tr("Criar", "Create"), [passphraseField])).value : "";
    const k = await keychainApi.generate(a.label, a.kind ?? "ed25519", typed, !!typed);
    await keychain();
    call.done(tr(`Chave "${k.label}" criada`, `Key "${k.label}" created`));
    return `created ${k.id}, ${k.fingerprint}\n${k.publicKey}`;
  },

  import_key: async (a, call) => {
    const typed = a.has_passphrase ? (await call.ask(tr(`Passphrase de ${a.path}`, `Passphrase of ${a.path}`), [], tr("Importar", "Import"), [passphraseField])).value : "";
    const k = await keychainApi.import({ label: a.label, path: absolute(a.path), passphrase: typed, savePassphrase: !!typed });
    await keychain();
    call.done(tr(`Chave "${k.label}" importada`, `Key "${k.label}" imported`));
    return `imported ${k.id}, ${k.fingerprint}\n${k.publicKey}`;
  },

  edit_key: async (a, call) => {
    const k = keyOf(a.key);
    const after = await keychainApi.update(k.id, a.label ?? k.label, a.certificate === undefined ? k.certificate : a.certificate.trim() || null);
    await keychain();
    const read = async () => (await keychainApi.keys()).find((x) => x.id === k.id);
    call.done(tr(`Chave "${after.label}" editada`, `Key "${after.label}" edited`), restore(read, after, () => keychainApi.update(k.id, k.label, k.certificate).then(keychain)));
    return `saved "${after.label}"`;
  },

  delete_key: async (a, call) => {
    const k = keyOf(a.key);
    await call.confirm(tr(`Apagar a chave "${k.label}"?`, `Delete the key "${k.label}"?`), [k.fingerprint, tr("Isso não pode ser desfeito.", "This can't be undone.")], DELETE);
    await keychainApi.remove(k.id);
    await keychain();
    call.done(tr(`Chave "${k.label}" apagada`, `Key "${k.label}" deleted`));
    return `deleted "${k.label}"`;
  },

  save_key_to_disk: async (a, call) => {
    const k = keyOf(a.key);
    const path = absolute(a.path);
    await call.confirm(tr(`Salvar a chave privada "${k.label}" neste arquivo?`, `Save the private key "${k.label}" to this file?`), [path, tr("Se o arquivo já existir, será substituído.", "If the file already exists, it will be replaced.")], tr("Salvar", "Save"));
    await keychainApi.saveToDisk(k.id, path);
    call.done(tr(`Chave "${k.label}" salva em ${path}`, `Key "${k.label}" saved to ${path}`));
    return `saved to ${path}`;
  },

  install_key: async (a, call) => {
    const k = keyOf(a.key);
    const h = hostOf(a.host);
    await call.confirm(tr(`Instalar a chave "${k.label}" em "${h.label}"?`, `Install the key "${k.label}" on "${h.label}"?`), [address(h), tr("Quem tiver esta chave poderá entrar nele.", "Whoever has this key will be able to log in to it.")], tr("Instalar", "Install"));
    await withDialogs(call, () => withAnswers((answers) => keychainApi.install(k.id, h.id, answers)));
    await useHosts.getState().load();
    call.done(tr(`Chave "${k.label}" instalada em ${h.label}`, `Key "${k.label}" installed on ${h.label}`));
    return `"${k.label}" can now log in to ${h.label}`;
  },

  save_identity: async (a, call) => {
    const old = a.identity ? identityOf(a.identity) : null;
    const draft = { label: a.label ?? old?.label ?? "", username: a.username ?? old?.username ?? "", keyId: a.key === undefined ? (old?.keyId ?? null) : idOrNull(a.key, keyOf) };
    const name = draft.label || draft.username;
    let password: SecretChange = { action: "keep" };
    if (a.type_password) {
      password = { action: "set", value: (await call.ask(tr(`Senha para "${name}"`, `Password for "${name}"`), [], tr("Salvar", "Save"), [{ key: "value", label: tr("Senha", "Password"), secret: true }])).value };
    } else if (a.forget_password) {
      await call.confirm(tr(`Apagar a senha guardada de "${name}"?`, `Delete the saved password of "${name}"?`), [], DELETE);
      password = { action: "clear" };
    }
    const saved = await keychainApi.saveIdentity(old?.id ?? null, draft, password);
    await keychain();
    call.done(
      tr(`Identidade "${saved.label}" salva`, `Identity "${saved.label}" saved`),
      restore(() => identityById(saved.id), saved, () =>
        (old ? keychainApi.saveIdentity(old.id, { label: old.label, username: old.username, keyId: old.keyId }, { action: "keep" }) : keychainApi.removeIdentity(saved.id)).then(keychain),
      ),
    );
    return `saved ${saved.id} "${saved.label}"`;
  },

  delete_identity: async (a, call) => {
    const i = identityOf(a.identity);
    await call.confirm(tr(`Apagar a identidade "${i.label}"?`, `Delete the identity "${i.label}"?`), [i.username, tr("A senha guardada também será apagada.", "The saved password will also be deleted.")], DELETE);
    await keychainApi.removeIdentity(i.id);
    await keychain();
    call.done(tr(`Identidade "${i.label}" apagada`, `Identity "${i.label}" deleted`), async () => {
      await keychainApi.saveIdentity(null, { label: i.label, username: i.username, keyId: i.keyId }, { action: "keep" });
      await keychain();
      return true;
    });
    return `deleted "${i.label}"`;
  },

  // ---------- túneis ----------
  list_tunnels: async () => {
    await useTunnels.getState().load();
    return useTunnels.getState().tunnels.map(tunnelText).join("\n") || "There are no tunnels.";
  },

  save_tunnel: async (a, call) => {
    const old = a.tunnel ? tunnelOf(a.tunnel) : null;
    const base: Tunnel = old ?? { id: "", label: "", kind: "local", hostId: "", bindAddress: "127.0.0.1", bindPort: 0, targetHost: "", targetPort: 0 };
    const saved = await tunnelsApi.save({
      id: base.id,
      label: a.label ?? base.label,
      kind: a.kind ?? base.kind,
      hostId: a.host ? hostOf(a.host).id : base.hostId,
      bindAddress: a.bind_address ?? base.bindAddress,
      bindPort: a.bind_port ?? base.bindPort,
      targetHost: a.target_host ?? base.targetHost,
      targetPort: a.target_port ?? base.targetPort,
    });
    const load = () => useTunnels.getState().load();
    await load();
    call.done(
      tr(`Túnel "${saved.label}" salvo`, `Tunnel "${saved.label}" saved`),
      restore(() => tunnelById(saved.id), saved, async () => {
        if (old) await tunnelsApi.save(old);
        else await tunnelsApi.remove(saved.id);
        await load();
      }),
    );
    return tunnelText(saved);
  },

  delete_tunnel: async (a, call) => {
    const t = tunnelOf(a.tunnel);
    await call.confirm(tr(`Apagar o túnel "${t.label}"?`, `Delete the tunnel "${t.label}"?`), [tunnelText(t).replace(`${t.id} `, "")], DELETE);
    await tunnelsApi.remove(t.id);
    await useTunnels.getState().load();
    call.done(
      tr(`Túnel "${t.label}" apagado`, `Tunnel "${t.label}" deleted`),
      restore(() => tunnelById(t.id), undefined, () => tunnelsApi.save(t).then(() => useTunnels.getState().load())),
    );
    return `deleted "${t.label}"`;
  },

  start_tunnel: async (a, call) => {
    const t = tunnelOf(a.tunnel);
    const { refresh, setStarting } = useTunnels.getState();
    const by = await use(a.grant, await tunnelConfig(t));
    if (!by) await call.confirm(tr(`Iniciar o túnel "${t.label}"?`, `Start the tunnel "${t.label}"?`), [tunnelText(t).replace(`${t.id} `, "")], tr("Iniciar", "Start"));
    setStarting(t.id, true);
    try {
      const warning = await withDialogs(call, () => withAnswers((answers) => tunnelsApi.start(t.id, answers)));
      call.done(tr(`Túnel "${t.label}" iniciado${by ? ` por ${by}` : ""}`, `Tunnel "${t.label}" started${by ? ` by ${by}` : ""}`));
      await refresh();
      return `${tunnelText(t)}${warning ? `\nWarning: ${warning}` : ""}${a.grant && !by ? "\nThe grant was not accepted, so the user was asked. Use authorize_program to get another one." : ""}`;
    } finally {
      setStarting(t.id, false);
      await refresh().catch(() => {});
    }
  },

  authorize_program: async (args, call) => {
    const program = args.program.trim();
    if (!program) throw new Error("give the name of the program");
    const t = tunnelOf(args.tunnel);
    const config = await tunnelConfig(t);
    await call.confirm(
      tr(`Deixar "${program}" iniciar o túnel sem confirmar?`, `Let "${program}" start the tunnel without confirming?`),
      [
        tunnelText(t).replace(`${t.id} `, ""),
        tr(`Até ${MAX_PER_HOUR} vezes por hora. Se a configuração mudar, volta a perguntar.`, `Up to ${MAX_PER_HOUR} times per hour. If the settings change, it asks again.`),
        tr("Para retirar: botão Claude.", "To take it back: Claude button."),
      ],
      tr("Autorizar", "Allow"),
    );
    const code = await authorize(program, t.label, config);
    call.done(tr(`"${program}" autorizado: ${t.label}`, `"${program}" allowed: ${t.label}`));
    return `grant ${code}`;
  },

  revoke_programs: async (args, call) => {
    const n = revoke(args.program);
    if (n) call.done(tr(`${n} ${n === 1 ? "autorização retirada" : "autorizações retiradas"}`, `${n} ${n === 1 ? "permission" : "permissions"} removed`));
    return `revoked ${n}`;
  },

  stop_tunnel: async (a, call) => {
    const t = tunnelOf(a.tunnel);
    await call.confirm(tr(`Parar o túnel "${t.label}"?`, `Stop the tunnel "${t.label}"?`), [tr("As conexões que passam por ele caem.", "The connections through it drop.")], tr("Parar", "Stop"));
    await stopTunnel(t.id);
    call.done(tr(`Túnel "${t.label}" parado`, `Tunnel "${t.label}" stopped`));
    return tunnelText(t);
  },

  // ---------- snippets ----------
  list_snippets: async (a) => {
    await useSnippets.getState().load();
    const list = useSnippets.getState().snippets.filter((s) => matches(a.search ?? "", s.name, s.command, s.package));
    return (
      list.map((s) => show({ id: s.id, name: s.name, package: s.package, command: s.command, variables: snippetVars(s.command).map((v) => (v.initial ? `${v.name} (default ${v.initial})` : v.name)), hosts: s.hostIds.map(hostName) })).join("\n") ||
      "No snippets found."
    );
  },

  save_snippet: async (a, call) => {
    const old = a.snippet ? snippetOf(a.snippet) : null;
    if (!old && (!a.name || !a.command)) throw new Error('a new snippet needs "name" and "command"');
    const draft = {
      name: a.name ?? old?.name ?? "",
      command: a.command ?? old?.command ?? "",
      package: a.package === undefined ? (old?.package ?? null) : a.package.trim() || null,
      hostIds: a.hosts ? a.hosts.map((h: string) => hostOf(h).id) : (old?.hostIds ?? []),
    };
    const saved = await snippetsApi.save(old?.id ?? null, draft);
    const load = () => useSnippets.getState().load();
    await load();
    call.done(
      tr(`Snippet "${saved.name}" salvo`, `Snippet "${saved.name}" saved`),
      restore(() => snippetById(saved.id), saved, async () => {
        if (old) {
          const { id, ...before } = old;
          await snippetsApi.save(id, before);
        } else await snippetsApi.remove(saved.id);
        await load();
      }),
    );
    return `saved ${saved.id} "${saved.name}"`;
  },

  delete_snippet: async (a, call) => {
    const { id, ...s } = snippetOf(a.snippet);
    await call.confirm(tr(`Apagar o snippet "${s.name}"?`, `Delete the snippet "${s.name}"?`), [hideText(s.command)], DELETE);
    await useSnippets.getState().remove(id);
    call.done(tr(`Snippet "${s.name}" apagado`, `Snippet "${s.name}" deleted`), async () => {
      await useSnippets.getState().save(null, s);
      return true;
    });
    return `deleted "${s.name}"`;
  },

  // ---------- workspaces ----------
  list_workspaces: async () => {
    await useWorkspaces.getState().load();
    return useWorkspaces.getState().workspaces.map(workspaceText).join("\n") || "There are no workspaces.";
  },

  save_workspace: async (a, call) => {
    if (a.from_tab && a.terminals) throw new Error('use "from_tab" or "terminals", not both');
    const { workspaces, load } = useWorkspaces.getState();
    const old = a.workspace ? workspaceOf(a.workspace) : null;
    const tab = a.from_tab ? tabOf(a.from_tab) : null;
    const name = a.name?.trim() ?? old?.name;
    if (!name) throw new Error('missing "name"');
    if (workspaces.some((w) => w.name === name && w.id !== old?.id)) throw new Error(`"${name}" already exists; pass it in "workspace" to edit it`);
    const panes = tab
      ? tab.panes.filter((p) => p.target.type === "host" || p.target.type === "local").map((p) => ({ hostId: paneHostId(p), title: p.title, command: p.command }))
      : a.terminals
        ? a.terminals.map((p: any) => ({ hostId: p.host ? hostOf(p.host).id : null, title: p.title || null, command: p.command || null }))
        : (old?.panes ?? []);
    if (!panes.length) throw new Error("a workspace needs at least one saved host or a terminal of this computer");
    const saved = await workspacesApi.save({ id: old?.id ?? "", name, layout: a.layout ?? tab?.layout ?? old?.layout ?? "grid", panes });
    await load();
    call.done(
      tr(`Workspace "${name}" salvo`, `Workspace "${name}" saved`),
      restore(() => workspaceById(saved.id), saved, async () => {
        if (old) await workspacesApi.save(old);
        else await workspacesApi.remove(saved.id);
        await load();
      }),
    );
    return workspaceText(saved);
  },

  open_workspace: async (a, call) => {
    const w = workspaceOf(a.workspace);
    const commands = w.panes.filter((p) => p.command);
    if (commands.length) await call.confirm(tr(`Abrir o workspace "${w.name}" e rodar os comandos dele?`, `Open the workspace "${w.name}" and run its commands?`), commands.map((p) => `${hostName(p.hostId)}: ${p.command}`), tr("Abrir", "Open"));
    return opened(call, tr(`Workspace "${w.name}" aberto`, `Workspace "${w.name}" opened`), () => openWorkspace(w));
  },

  delete_workspace: async (a, call) => {
    const w = workspaceOf(a.workspace);
    await call.confirm(tr(`Apagar o workspace "${w.name}"?`, `Delete the workspace "${w.name}"?`), [], DELETE);
    await workspacesApi.remove(w.id);
    await useWorkspaces.getState().load();
    call.done(
      tr(`Workspace "${w.name}" apagado`, `Workspace "${w.name}" deleted`),
      restore(() => workspaceById(w.id), undefined, () => workspacesApi.save(w).then(() => useWorkspaces.getState().load())),
    );
    return `deleted "${w.name}"`;
  },

  // ---------- servidores conhecidos ----------
  list_known_hosts: async (a) =>
    (await knownHostsApi.list())
      .filter((k) => matches(a.search ?? "", k.pattern, k.key.fingerprint))
      .map((k) => `${k.pattern} ${k.key.algorithm} ${k.key.fingerprint}`)
      .join("\n") || "No server keys found.",

  forget_known_host: async (a, call) => {
    const k = (await knownHostsApi.list()).find((x) => x.pattern === a.pattern && x.key.fingerprint === a.fingerprint);
    if (!k) throw new Error("server key not found; see list_known_hosts");
    await call.confirm(tr(`Esquecer a chave de ${k.pattern}?`, `Forget the key of ${k.pattern}?`), [k.key.fingerprint, tr("A próxima conexão vai perguntar de novo se confia no servidor.", "The next connection will ask again whether to trust the server.")], tr("Esquecer", "Forget"));
    await knownHostsApi.forget(k.pattern, k.key.fingerprint);
    call.done(tr(`Chave de ${k.pattern} esquecida`, `Key of ${k.pattern} forgotten`));
    return `forgotten: ${k.pattern}`;
  },

  import_known_hosts: async (_, call) => {
    await call.confirm(tr("Confiar nos servidores do ~/.ssh/known_hosts?", "Trust the servers in ~/.ssh/known_hosts?"), [], tr("Confiar", "Trust"));
    const n = await knownHostsApi.import();
    call.done(tr(`${n} chaves de servidores importadas`, `${n} server keys imported`));
    return `${n} key(s) imported`;
  },

  // ---------- registros ----------
  list_logs: async (a) =>
    (await logsApi.list())
      .filter((l) => (!a.bookmarked || l.bookmarked) && matches(a.search ?? "", l.title, l.address, l.protocol, l.error))
      .sort((x, y) => y.startedAt - x.startedAt)
      .slice(0, a.limit ?? 50)
      .map((l) => `${l.id} ${new Date(l.startedAt * 1000).toISOString().slice(0, 16)} "${l.title}" ${l.address} ${l.protocol} ${l.status}${l.endedAt ? ` after ${l.endedAt - l.startedAt}s` : ""}${l.hasRecording ? ", recorded" : ""}${l.bookmarked ? " ★" : ""}${l.error ? `: ${l.error}` : ""}`)
      .join("\n") || "No connections found.",

  read_recording: async (a) => hideText(plain(new TextDecoder().decode(decodeBase64(await logsApi.recording(a.log)))).trimEnd().split("\n").slice(-(a.lines ?? 200)).join("\n")) || "(empty)",

  bookmark_log: async (a, call) => {
    const l = find(await logsApi.list(), a.log, (x) => [x.id, x.title], "log");
    await logsApi.bookmark(l.id, a.on);
    call.done(tr(`Marcador em "${l.title}": ${a.on ? "sim" : "não"}`, `Bookmark on "${l.title}": ${a.on ? "yes" : "no"}`), async () => {
      await logsApi.bookmark(l.id, l.bookmarked);
      return true;
    });
    return a.on ? "bookmarked" : "bookmark removed";
  },

  delete_logs: async (a, call) => {
    if (!!a.all === !!a.logs?.length) throw new Error('use "logs" or "all"');
    const all = await logsApi.list();
    const list = a.all ? all : a.logs.map((id: string) => find(all, id, (x) => [x.id], "log"));
    await call.confirm(
      tr(`Apagar ${list.length} registro(s) e as gravações?`, `Delete ${list.length} log(s) and the recordings?`),
      [...list.slice(0, 20).map((l: any) => `${l.title} · ${l.address}`), tr("Isso não pode ser desfeito.", "This can't be undone.")],
      DELETE,
    );
    if (a.all) await logsApi.clear();
    else for (const l of list) await logsApi.remove(l.id);
    call.done(tr(`${list.length} registro(s) apagado(s)`, `${list.length} log(s) deleted`));
    return `deleted ${list.length} log(s)`;
  },

  // ---------- preferências e backup ----------
  view_settings: async () => {
    const s = currentSettings();
    return `${show(Object.fromEntries(Object.entries(SETTINGS).map(([arg, key]) => [arg, s[key]])))}\nTerminal themes: ${terminalThemes.map((t) => t.id).join(", ")}`;
  },

  edit_settings: async (a, call) => {
    const { set } = useSettings.getState();
    const patch = Object.fromEntries(Object.entries(a).map(([arg, v]) => [SETTINGS[arg], arg === "terminal_theme" ? find(terminalThemes, v, (t) => [t.id, t.name], "theme").id : v]));
    const before = currentSettings();
    set(patch);
    call.done(tr("Preferências alteradas", "Preferences changed"), restore(async () => currentSettings(), currentSettings(), async () => set(before)));
    return vaultTools.view_settings({}, call);
  },

  create_backup: async (a, call) => {
    const path = absolute(a.path);
    const typed = await call.ask(
      tr("Criar um backup do Kestrel neste arquivo?", "Create a Kestrel backup in this file?"),
      [path, tr("Leva tudo, inclusive senhas e chaves privadas, cifrado com a senha abaixo. Sem ela não há como abrir.", "It includes everything, passwords and private keys too, encrypted with the password below. Without it, the file can't be opened.")],
      tr("Criar backup", "Create backup"),
      [
        { key: "a", label: tr("Senha do backup (ao menos 8 caracteres)", "Backup password (at least 8 characters)"), secret: true },
        { key: "b", label: tr("Repita a senha", "Repeat the password"), secret: true },
      ],
    );
    if (typed.a !== typed.b) throw new Error("the two passwords the user typed are different; nothing was saved");
    await backupApi.export(path, typed.a, currentSettings());
    call.done(tr(`Backup salvo em ${path}`, `Backup saved to ${path}`));
    return `saved to ${path}`;
  },

  restore_backup: async (a, call) => {
    const path = absolute(a.path);
    const typed = await call.ask(
      tr("Restaurar este backup?", "Restore this backup?"),
      [path, tr("Um item que exista nos dois fica com a versão do backup.", "If an item exists in both, the backup's version is kept.")],
      tr("Restaurar", "Restore"),
      [{ key: "a", label: tr("Senha do backup", "Backup password"), secret: true }],
    );
    const r = await backupApi.import(path, typed.a);
    restoreSettings(r.settings);
    for (const store of [useHosts, useKeychain, useSnippets, useTunnels, useWorkspaces]) await store.getState().load();
    call.done(tr("Backup restaurado", "Backup restored"));
    return `restored: ${r.hosts} host(s), ${r.keys} key(s), ${r.snippets} snippet(s), ${r.tunnels} tunnel(s)`;
  },

  open_page: async (a, call) => {
    const { go, show: view, edit } = useUi.getState();
    if (a.page === "files") {
      if (a.host) await withDialogs(call, () => openHostFiles(hostOf(a.host)));
      else view({ kind: "files" });
    } else if (a.page === "terminals") {
      if (!useTabs.getState().activeId) throw new Error("there are no open terminals");
      view({ kind: "tab" });
    } else {
      go(a.page === "known_hosts" ? "knownHosts" : (a.page as VaultPage));
      if (a.host) edit({ type: "host", id: hostOf(a.host).id });
    }
    return `showing ${a.page}`;
  },
};
