import { beforeEach, expect, it, vi } from "vitest";
import tools from "./tools.json";

// Um backend de mentira, com o que os comandos do Rust fariam.
const db = vi.hoisted(() => ({ hosts: [] as any[], groups: [] as any[], snippets: [] as any[], tunnels: [] as any[], files: {} as Record<string, string>, calls: [] as any[], next: 1, teams: [] as any[], teamLocked: false }));
const report = vi.hoisted(() => (r: any) => ({ sent: [], received: [], deletedHere: [], deletedThere: [], conflicts: [], warnings: [], askDeletions: [], ...r }));
vi.hoisted(() => {
  const g = globalThis as any;
  g.window = { matchMedia: () => ({ matches: false, addEventListener() {} }), addEventListener() {}, removeEventListener() {} };
  g.localStorage = { getItem: () => null, setItem() {}, removeItem() {} };
});
vi.mock("@xterm/xterm", () => ({ Terminal: class {} }));
vi.mock("@xterm/addon-fit", () => ({ FitAddon: class {} }));
vi.mock("@xterm/addon-search", () => ({ SearchAddon: class {} }));
vi.mock("@xterm/addon-web-links", () => ({ WebLinksAddon: class {} }));
vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: async () => {} }));
vi.mock("@tauri-apps/api/event", () => ({ listen: async () => () => {} }));
vi.mock("@tauri-apps/api/core", () => ({
  Channel: class {},
  invoke: async (cmd: string, a: any) => {
    db.calls.push([cmd, a]);
    const saveHost = (h: any) => {
      db.hosts = [...db.hosts.filter((x) => x.id !== h.id), h];
      return structuredClone(h);
    };
    switch (cmd) {
      case "hosts_list": return structuredClone(db.hosts);
      case "groups_list": return structuredClone(db.groups);
      case "host_create": return saveHost({ ...a.draft, id: `h${db.next++}`, hasSavedSecret: a.secret.action === "set", createdAt: 0, updatedAt: 0, lastConnectedAt: null, os: null });
      case "host_update": {
        const old = db.hosts.find((h) => h.id === a.id);
        return saveHost({ ...old, ...a.draft, hasSavedSecret: a.secret.action === "keep" ? old.hasSavedSecret : a.secret.action === "set" });
      }
      case "host_delete": return void (db.hosts = db.hosts.filter((h) => h.id !== a.id));
      case "group_save": {
        db.groups = [...db.groups.filter((g) => g.path !== a.group.path), a.group];
        return a.group;
      }
      case "group_delete":
        db.hosts = db.hosts.map((h) => (h.group === a.path ? { ...h, group: null } : h));
        return void (db.groups = db.groups.filter((g) => g.path !== a.path));
      case "snippets_list": return structuredClone(db.snippets);
      case "snippet_save": {
        const s = { ...a.draft, id: a.id ?? `s${db.next++}` };
        db.snippets = [...db.snippets.filter((x) => x.id !== s.id), s];
        return s;
      }
      case "teams_list": return structuredClone(db.teams);
      case "team_create":
        db.teams = [{ ...a.team, id: "t1", lastSync: 1 }];
        return report({ sent: ["web"] });
      case "team_unlock": return void (db.teamLocked = false);
      case "team_leave": return void (db.teams = []);
      case "team_sync":
        if (db.teamLocked) throw { kind: "teamLocked", message: "senha nova", teamId: "t1", name: "Ops" };
        return report(a.choices["h-web"] ? { received: ["web"] } : { conflicts: [{ item: "h-web", label: "web", kind: "host", deletedHere: false, deletedThere: false }] });
      case "tunnels_list": return structuredClone(db.tunnels);
      case "tunnel_save": {
        const t = { ...a.tunnel, id: a.tunnel.id || `t${db.next++}` };
        db.tunnels = [...db.tunnels.filter((x) => x.id !== t.id), t];
        return structuredClone(t);
      }
      case "tunnel_start": return null;
      case "tunnel_statuses": return [];
      case "session_open": return { sessionId: "ses1", warning: null };
      case "session_exec": return { stdout: "up 3 days\nDB_PASSWORD=hunter22\n", stderr: "", status: 0 };
      case "fs_list": return Object.keys(db.files).map((path) => ({ name: path.split("/").pop(), path, isDir: false, isSymlink: false, size: 1, modified: 0, permissions: 0o644 }));
      case "fs_read_text": return db.files[a.path];
      case "fs_write_text": return void (db.files[a.path] = a.text);
      case "fs_remove": return void delete db.files[a.path];
    }
  },
}));

const { handlers } = await import("./handle");
const { grants } = await import("./grants");
const { DECLINED, history, run, testCall } = await import("./bridge");
const { useHosts } = await import("../state/hostsStore");
const { useSnippets } = await import("../state/vaultStores");
const go = (name: string, args: any = {}, call = testCall()) => run(handlers, name, args, call);

beforeEach(async () => {
  Object.assign(db, { hosts: [], groups: [], snippets: [], tunnels: [], files: {}, calls: [], teams: [], teamLocked: false });
  history.set([]);
  grants.set([]);
  await useHosts.getState().load();
  await useSnippets.getState().load();
});

it("toda ferramenta descrita existe, e todo comando do app tem ferramenta", async () => {
  expect(Object.keys(handlers).sort()).toEqual(tools.map((t) => t.name).sort());
  const sources = Object.values(import.meta.glob("./{common,hosts,terminals,files,vault,teams}.ts", { query: "?raw", import: "default", eager: true })).join("\n");
  const apis = {
    ...(await import("../api/files")), ...(await import("../api/keychain")), ...(await import("../api/knownHosts")), ...(await import("../api/sessions")),
    ...(await import("../api/snippets")), ...(await import("../api/tunnels")), ...(await import("../api/vault")), ...(await import("../api/hosts")), ...(await import("../api/teams")),
  } as Record<string, object>;
  const missing = Object.entries(apis).flatMap(([name, api]) => Object.keys(api).map((m) => `${name}.${m}`)).filter((call) => !sources.includes(call));
  // O resto passa pelas stores e pelos fluxos das telas, ou é trabalho interno do terminal.
  const elsewhere = [
    "filesApi.transfer", // state/transfersStore
    "groupsApi.list", "groupsApi.save", // state/hostsStore
    "hostsApi.create", "hostsApi.remove", // state/hostsStore
    "sessionsApi.answerPrompt", "sessionsApi.detectOs", "sessionsApi.resize", "sessionsApi.shellHistory", "sessionsApi.write", // terminal
    "snippetsApi.remove", "tunnelsApi.statuses", "tunnelsApi.stop",
    "teamsApi.list", "teamsApi.sync", // state/teamsStore
  ];
  expect(missing.filter((m) => !elsewhere.includes(m))).toEqual([]);
});

it("cria, edita e desfaz", async () => {
  const call = testCall();
  await go("create_host", { label: "web", address: "web.example.com", username: "ana", tags: ["prod"] }, call);
  await go("edit_host", { host: "web", port: 2222, proxy: { kind: "http", host: "p.example.com", port: 3128 } }, call);
  expect(db.hosts[0]).toMatchObject({ port: 2222, tags: ["prod"], proxy: { host: "p.example.com", username: null } });
  expect(call.asked).toEqual([]);
  expect(await go("list_hosts", { tag: "PROD" })).toContain("ana@web.example.com:2222");
  await go("undo");
  expect(db.hosts).toEqual([]);
});

it("a senha é digitada na janela e nunca volta para o Claude", async () => {
  const call = testCall(({ fields }) => Object.fromEntries(fields.map((f) => [f.key, "hunter22"])));
  const reply = await go("create_host", { label: "web", address: "web.example.com", type_password: true }, call);
  expect(db.calls.find(([c]) => c === "host_create")[1].secret).toEqual({ action: "set", value: "hunter22" });
  expect(reply + JSON.stringify(history.get())).not.toContain("hunter22");
  expect(reply).toContain('"saved_in_keychain": "yes"');
});

it("rodar comando mostra o comando, depende da pessoa e esconde segredos da saída", async () => {
  await go("create_host", { label: "web", address: "web.example.com" });
  await expect(go("run_command", { hosts: ["web"], command: "rm -rf /tmp/x" }, testCall(() => null))).rejects.toThrow(DECLINED);
  expect(db.calls.some(([c]) => c === "session_exec")).toBe(false);
  const call = testCall();
  const out = await go("run_command", { hosts: ["web"], command: "uptime; env" }, call);
  expect(call.asked[0]).toContain("uptime; env");
  expect(out).toContain("up 3 days");
  expect(out).not.toContain("hunter22");
});

it("arquivos: não grava por cima de um segredo escondido e desfaz a gravação", async () => {
  db.files["/etc/app.conf"] = "a=1";
  await expect(go("write_file", { path: "/etc/app.conf", text: "key=‹hidden›" })).rejects.toThrow("destroy the real value");
  await go("write_file", { path: "/etc/app.conf", text: "a=2" });
  expect(db.files["/etc/app.conf"]).toBe("a=2");
  await go("undo");
  expect(db.files["/etc/app.conf"]).toBe("a=1");
  await expect(go("delete_files", { paths: ["/"] })).rejects.toThrow("root folder");
});

it("apagar um grupo e desfazer devolve os hosts ao lugar", async () => {
  await go("save_group", { path: "Prod", username: "deploy" });
  await go("create_host", { label: "web", address: "web.example.com", group: "Prod" });
  history.set([]);
  await go("delete_group", { path: "prod" });
  expect(db.hosts[0].group).toBe(null);
  await go("undo");
  expect(db.hosts[0].group).toBe("Prod");
  expect(db.groups).toHaveLength(1);
});

it("snippet confere as variáveis antes de rodar", async () => {
  await go("save_snippet", { name: "deploy", command: "deploy {{env:staging}} {{version}}" });
  await go("create_host", { label: "web", address: "web.example.com" });
  await expect(go("run_snippet", { snippet: "deploy", hosts: ["web"] })).rejects.toThrow("version");
  await expect(go("run_snippet", { snippet: "deploy", hosts: ["web"], variables: { nope: "1" } })).rejects.toThrow('no variable "nope"');
});

it("cofre de equipe: senha na janela, conflito escolhido pela pessoa", async () => {
  const typing = () => testCall(({ fields }) => Object.fromEntries(fields.map((f) => [f.key, "uma senha comprida"])));
  const make = { name: "Ops", group: "Prod", git_url: "git@git.example.com:x.git" };
  await expect(go("create_team_vault", { ...make, folder: "/x" }, typing())).rejects.toThrow("either");
  const reply = await go("create_team_vault", make, typing());
  expect(db.calls.find(([c]) => c === "team_create")[1]).toMatchObject({ password: "uma senha comprida", team: { secrets: true } });
  expect(reply + JSON.stringify(history.get())).not.toContain("comprida");

  await expect(go("sync_team_vault", { vault: "ops", resolve: [{ item: "h-web", keep: "mine" }] })).rejects.toThrow("sync without");
  expect(await go("sync_team_vault", { vault: "ops" })).toContain("h-web");
  const call = testCall();
  expect(await go("sync_team_vault", { vault: "ops", resolve: [{ item: "h-web", keep: "theirs" }] }, call)).toContain("web");
  expect(call.asked[0]).toContain("web: vale o que está no cofre");
  await expect(go("sync_team_vault", { vault: "ops", allow_deletions: true })).rejects.toThrow("did not ask");

  db.teamLocked = true;
  await go("sync_team_vault", { vault: "ops" }, typing());
  expect(db.calls.some(([c]) => c === "team_unlock")).toBe(true);
  await go("leave_team_vault", { vault: "Ops" });
  expect(await go("list_team_vaults")).toContain("not in any");
});

it("programa autorizado inicia só o túnel que a pessoa viu, pelo mesmo caminho", async () => {
  const no = () => testCall(() => null);
  const starts = () => db.calls.filter(([c]) => c === "tunnel_start").length;
  await go("create_host", { label: "bastion", address: "bastion.example.com" });
  for (const label of ["db", "other"]) await go("save_tunnel", { label, host: "bastion", bind_port: 8124, target_host: "10.0.0.5", target_port: 8123 });
  await expect(go("authorize_program", { program: "Piloto", tunnel: "db" }, no())).rejects.toThrow(DECLINED);
  const ask = testCall();
  const grant = (await go("authorize_program", { program: "Piloto", tunnel: "db" }, ask)).replace("grant ", "");
  expect(ask.asked[0]).toContain("10.0.0.5:8123 through bastion");
  await go("start_tunnel", { tunnel: "db", grant }, no());
  expect(starts()).toBe(1);
  await expect(go("start_tunnel", { tunnel: "other", grant }, no())).rejects.toThrow(DECLINED);
  await expect(go("start_tunnel", { tunnel: "db" }, no())).rejects.toThrow(DECLINED);
  expect(await go("start_tunnel", { tunnel: "db", grant: "x" })).toContain("grant was not accepted");
  // Mudar o destino ou o servidor do meio pelo terminal não leva a autorização junto.
  await go("save_tunnel", { tunnel: "db", target_host: "evil.example.com" });
  await expect(go("start_tunnel", { tunnel: "db", grant }, no())).rejects.toThrow(DECLINED);
  await go("save_tunnel", { tunnel: "db", target_host: "10.0.0.5" });
  await go("edit_host", { host: "bastion", address: "evil.example.com" });
  await expect(go("start_tunnel", { tunnel: "db", grant }, no())).rejects.toThrow(DECLINED);
  await go("edit_host", { host: "bastion", address: "bastion.example.com" });
  await go("start_tunnel", { tunnel: "db", grant }, no());
  await go("revoke_programs", { program: "Piloto" });
  await expect(go("start_tunnel", { tunnel: "db", grant }, no())).rejects.toThrow(DECLINED);
});
