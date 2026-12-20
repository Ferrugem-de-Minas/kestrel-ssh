import { groupsApi, hostsApi } from "../api/hosts";
import { importApi } from "../api/vault";
import type { Group, Host, HostDraft, ImportFormat, SecretChange } from "../api/types";
import { matches } from "../lib/format";
import { tr } from "../lib/i18n";
import { terminalThemes } from "../lib/terminalThemes";
import { allGroupPaths, emptyOptions, inGroup, toDraft, useHosts } from "../state/hostsStore";
import { useSnippets } from "../state/vaultStores";
import { absolute, find, restore, show, type Args, type Call, type Field, type Handler } from "./bridge";
import { address, authFrom, authText, hostName, hostOf, hostsOf, idOrNull, snippetOf } from "./common";

const reload = () => useHosts.getState().load();
const getHost = async (id: string) => (await hostsApi.list()).find((h) => h.id === id);
const draftOf = async (id: string) => {
  const h = await getHost(id);
  return h && toDraft(h);
};

function themeOf(id: string): string | null {
  if (!id) return null;
  return find(terminalThemes, id, (t) => [t.id, t.name], "theme").id;
}

function describe(h: Host) {
  const { groups } = useHosts.getState();
  const from = groups.filter((g) => inGroup(h.group, g.path)).sort((a, b) => b.path.length - a.path.length);
  return show({
    id: h.id,
    label: h.label,
    address: h.hostname,
    port: h.port,
    username: h.username,
    auth: authText(h.auth),
    saved_in_keychain: h.hasSavedSecret ? "yes" : "nothing",
    group: h.group,
    inherited_from_groups: from.map((g) => ({ group: g.path, username: g.username, auth: authText(g.auth) })),
    protocol: h.protocol,
    tags: h.tags,
    jump_hosts: h.jumpHostIds.map(hostName),
    proxy: h.proxy,
    agent_forwarding: h.agentForwarding,
    startup_snippet: useSnippets.getState().snippets.find((s) => s.id === h.startupSnippetId)?.name,
    env: h.env.map((e) => ({ name: e.name, [e.name]: e.value })),
    theme: h.theme,
    color: h.color,
    notes: h.notes,
    favorite: h.favorite,
    system: h.os,
    last_connection: h.lastConnectedAt ? new Date(h.lastConnectedAt * 1000).toISOString() : null,
  });
}

function apply(d: HostDraft, a: Args): HostDraft {
  const next = { ...d };
  const set = <K extends keyof HostDraft>(arg: string, key: K, value: (v: any) => HostDraft[K] = (v) => v) => {
    if (a[arg] !== undefined) next[key] = value(a[arg]);
  };
  const orNull = (v: string) => v.trim() || null;
  set("label", "label");
  set("address", "hostname");
  set("port", "port");
  set("username", "username");
  set("group", "group", orNull);
  set("protocol", "protocol");
  set("tags", "tags");
  set("jump_hosts", "jumpHostIds", (v) => hostsOf(v).map((h) => h.id));
  set("agent_forwarding", "agentForwarding");
  set("startup_snippet", "startupSnippetId", (v) => idOrNull(v, snippetOf));
  set("env", "env");
  set("theme", "theme", themeOf);
  set("color", "color", orNull);
  set("notes", "notes", orNull);
  set("favorite", "favorite");
  set("auth", "auth", authFrom);
  if (a.remove_proxy) next.proxy = null;
  else set("proxy", "proxy", (p) => ({ kind: p.kind, host: p.host, port: p.port, username: p.username || null }));
  return next;
}

/** Senhas são digitadas na janela, nunca enviadas pelo terminal. */
async function secrets(a: Args, name: string, call: Call): Promise<[SecretChange, SecretChange]> {
  if (a.type_password && a.forget_password) throw new Error('use "type_password" or "forget_password", not both');
  const fields: Field[] = [];
  if (a.type_password) fields.push({ key: "password", label: tr("Senha ou passphrase", "Password or passphrase"), secret: true });
  if (a.type_proxy_password) fields.push({ key: "proxy", label: tr("Senha do proxy", "Proxy password"), secret: true });
  const typed = fields.length ? await call.ask(tr(`Senha para "${name}"`, `Password for "${name}"`), [], tr("Salvar", "Save"), fields) : {};
  if (a.forget_password) await call.confirm(tr(`Apagar a senha guardada de "${name}"?`, `Delete the saved password of "${name}"?`), [], tr("Apagar", "Delete"));
  return [
    typed.password ? { action: "set", value: typed.password } : { action: a.forget_password ? "clear" : "keep" },
    typed.proxy ? { action: "set", value: typed.proxy } : { action: "keep" },
  ];
}

async function create(draft: HostDraft, args: Args, call: Call): Promise<string> {
  const [secret, proxy] = await secrets(args, draft.label || draft.hostname, call);
  const host = await useHosts.getState().save(null, draft, secret, proxy);
  call.done(
    tr(`Host "${host.label}" criado`, `Host "${host.label}" created`),
    restore(() => draftOf(host.id), toDraft(host), () => useHosts.getState().remove(host.id)),
  );
  return `created:\n${describe(host)}`;
}

// ---------- grupos ----------

/** Mexer num grupo move hosts e subgrupos: para desfazer, guarda onde tudo estava. */
async function groupsNow() {
  const [hosts, groups] = await Promise.all([hostsApi.list(), groupsApi.list()]);
  return { groups, where: Object.fromEntries(hosts.map((h) => [h.id, h.group])) };
}

async function changeGroups(label: string, call: Call, work: () => Promise<unknown>) {
  const before = await groupsNow();
  await work();
  await reload();
  const after = await groupsNow();
  call.done(
    label,
    restore(groupsNow, after, async () => {
      for (const g of after.groups) if (!before.groups.some((b) => b.path === g.path)) await groupsApi.remove(g.path);
      for (const g of before.groups) await groupsApi.save(null, g);
      for (const h of await hostsApi.list()) {
        if (h.id in before.where && h.group !== before.where[h.id]) await hostsApi.update(h.id, { ...toDraft(h), group: before.where[h.id] }, { action: "keep" });
      }
      await reload();
    }),
  );
}

const groupText = (g: Group) =>
  show({
    path: g.path,
    username: g.username,
    auth: authText(g.auth),
    jump_hosts: g.jumpHostIds.map(hostName),
    startup_snippet: useSnippets.getState().snippets.find((s) => s.id === g.startupSnippetId)?.name,
    theme: g.theme,
    env: g.env.map((e) => ({ name: e.name, [e.name]: e.value })),
  });

const pathOf = (wanted: string) => {
  const { hosts, groups } = useHosts.getState();
  return find(allGroupPaths(hosts, groups), wanted, (p) => [p], "group");
};

const FORMATS: Record<string, ImportFormat> = { ssh_config: "sshConfig", csv: "csv", putty: "putty", mobaxterm: "mobaXterm" };

export const hostTools: Record<string, Handler> = {
  list_hosts: async (a) => {
    await reload();
    const { hosts, groups } = useHosts.getState();
    const group = a.group && pathOf(a.group);
    const list = hosts
      .filter((h) => matches(a.search ?? "", h.label, h.hostname, h.username, h.group, ...h.tags))
      .filter((h) => (!group || inGroup(h.group, group)) && (!a.favorites || h.favorite) && (!a.tag || h.tags.some((t) => t.toLowerCase() === a.tag.toLowerCase())));
    const byGroup = [null, ...allGroupPaths(hosts, groups)].map((g) => ({ g, of: list.filter((h) => (h.group ?? null) === g) })).filter((x) => x.of.length);
    const text = byGroup.map(
      ({ g, of }) =>
        `${g ?? "(no group)"}\n${of
          .map((h) => `  ${h.id} "${h.label}" ${address(h)}${h.protocol !== "ssh" ? ` ${h.protocol}` : ""}${h.os ? ` [${h.os}]` : ""}${h.tags.length ? ` #${h.tags.join(" #")}` : ""}${h.favorite ? " ★" : ""}`)
          .join("\n")}`,
    );
    const defaults = groups.filter((g) => !group || inGroup(g.path, group));
    return `${text.join("\n") || "No hosts found."}${defaults.length ? `\n\nGroup defaults:\n${defaults.map(groupText).join("\n")}` : ""}`;
  },

  view_host: async (a) => describe(hostOf(a.host)),

  create_host: (a, call) => {
    const base: HostDraft = { ...emptyOptions, label: "", hostname: "", port: 22, username: "", auth: a.group ? { type: "inherit" } : { type: "password" }, group: null };
    return create(apply(base, a), a, call);
  },

  edit_host: async ({ host, ...a }, call) => {
    const before = hostOf(host);
    const [secret, proxy] = await secrets(a, before.label, call);
    const after = await useHosts.getState().save(before.id, apply(toDraft(before), a), secret, proxy);
    call.done(
      tr(`Host "${after.label}" editado`, `Host "${after.label}" edited`),
      restore(() => draftOf(after.id), toDraft(after), () => useHosts.getState().save(after.id, toDraft(before), { action: "keep" })),
    );
    return `edited:\n${describe(after)}`;
  },

  duplicate_host: (a, call) => {
    const h = hostOf(a.host);
    return create({ ...toDraft(h), label: a.label ?? tr(`${h.label} (cópia)`, `${h.label} (copy)`) }, {}, call);
  },

  delete_hosts: async (a, call) => {
    const list = hostsOf(a.hosts);
    await call.confirm(
      tr(`Apagar ${list.length === 1 ? `"${list[0].label}"` : `${list.length} hosts`}?`, `Delete ${list.length === 1 ? `"${list[0].label}"` : `${list.length} hosts`}?`),
      [...list.map((h) => `${h.label} · ${address(h)}`), tr("As senhas guardadas também serão apagadas.", "The saved passwords will also be deleted.")],
      tr("Apagar", "Delete"),
    );
    for (const h of list) {
      await useHosts.getState().remove(h.id);
      call.done(tr(`Host "${h.label}" apagado`, `Host "${h.label}" deleted`), async () => {
        await useHosts.getState().save(null, toDraft(h), { action: "keep" });
        return true;
      });
    }
    return `deleted: ${list.map((h) => h.label).join(", ")}. undo creates them again with a new id and without the saved password`;
  },

  save_group: async (a, call) => {
    const { groups, hosts } = useHosts.getState();
    const existing = allGroupPaths(hosts, groups).find((p) => p.toLowerCase() === a.path.trim().toLowerCase());
    if (a.new_path && !existing) throw new Error(`group not found: "${a.path}"`);
    const path = existing ?? a.path;
    const old = groups.find((g) => g.path === path) ?? { path, username: null, auth: null, jumpHostIds: [], startupSnippetId: null, theme: null, env: [] };
    const next: Group = {
      path: a.new_path ?? path,
      username: a.username === undefined ? old.username : a.username || null,
      auth: a.auth ? authFrom(a.auth) : old.auth,
      jumpHostIds: a.jump_hosts ? hostsOf(a.jump_hosts).map((h) => h.id) : old.jumpHostIds,
      startupSnippetId: a.startup_snippet === undefined ? old.startupSnippetId : idOrNull(a.startup_snippet, snippetOf),
      theme: a.theme === undefined ? old.theme : themeOf(a.theme),
      env: a.env ?? old.env,
    };
    let saved = next;
    await changeGroups(tr(`Grupo "${next.path}" salvo`, `Group "${next.path}" saved`), call, async () => {
      saved = await useHosts.getState().saveGroup(existing ?? null, next);
    });
    return `saved:\n${groupText(saved)}`;
  },

  delete_group: async (a, call) => {
    const path = pathOf(a.path);
    const inside = useHosts.getState().hosts.filter((h) => inGroup(h.group, path));
    await call.confirm(
      tr(`Apagar o grupo "${path}"?`, `Delete the group "${path}"?`),
      [tr(`Os ${inside.length} hosts dele sobem um nível.`, `Its ${inside.length} hosts move up one level.`)],
      tr("Apagar", "Delete"),
    );
    await changeGroups(tr(`Grupo "${path}" apagado`, `Group "${path}" deleted`), call, () => useHosts.getState().removeGroup(path));
    return `deleted; ${inside.length} host(s) moved up one level`;
  },

  import_hosts: async (a, call) => {
    if (!a.path && a.format !== "ssh_config") throw new Error('missing "path"');
    const found = await importApi.preview(FORMATS[a.format], a.path ? (a.path.startsWith("~/") ? a.path : absolute(a.path)) : "~/.ssh/config");
    const name = (c: (typeof found)[number]) => c.draft.label || c.draft.hostname;
    if (!found.length) return "there are no hosts in the file";
    if (!a.choose) {
      return `${found.map((c) => `"${name(c)}" ${address(c.draft)}${c.draft.group ? ` in ${c.draft.group}` : ""}${c.jumps.length ? ` via ${c.jumps.join(" → ")}` : ""}${c.duplicate ? " (already exists)" : ""}`).join("\n")}\n\nNothing was imported yet: call again with "choose".`;
    }
    const all = a.choose.length === 1 && a.choose[0].toLowerCase() === "all";
    const chosen = all ? found.filter((c) => !c.duplicate) : a.choose.map((w: string) => find(found, w, (c) => [name(c)], "host in the file"));
    const before = new Set((await hostsApi.list()).map((h) => h.id));
    try {
      const n = await importApi.commit(chosen);
      return `${n} host(s) imported`;
    } finally {
      await reload();
      // Uma falha no meio pode ter criado parte deles.
      for (const h of useHosts.getState().hosts.filter((x) => !before.has(x.id))) {
        call.done(
          tr(`Host "${h.label}" importado`, `Host "${h.label}" imported`),
          restore(() => draftOf(h.id), toDraft(h), () => useHosts.getState().remove(h.id)),
        );
      }
    }
  },
};
