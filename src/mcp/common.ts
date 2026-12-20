import { sessionsApi } from "../api/sessions";
import type { AuthMethod, Host } from "../api/types";
import { withAnswers } from "../services/connectFlow";
import { terminalRegistry } from "../services/terminalRegistry";
import { useDialogs } from "../state/dialogsStore";
import { useHosts } from "../state/hostsStore";
import { paneHostId, useTabs } from "../state/tabsStore";
import { useKeychain, useSnippets, useTunnels, useWorkspaces } from "../state/vaultStores";
import { attention, find, message, type Args, type Call } from "./bridge";

export const hostOf = (wanted: string) => find(useHosts.getState().hosts, wanted, (h) => [h.id, h.label, h.hostname], "host");
export const hostsOf = (list: string[]) => [...new Map(list.map(hostOf).map((h) => [h.id, h])).values()];
export const keyOf = (wanted: string) => find(useKeychain.getState().keys, wanted, (k) => [k.id, k.label], "key");
export const identityOf = (wanted: string) => find(useKeychain.getState().identities, wanted, (i) => [i.id, i.label], "identity");
export const snippetOf = (wanted: string) => find(useSnippets.getState().snippets, wanted, (s) => [s.id, s.name], "snippet");
export const tunnelOf = (wanted: string) => find(useTunnels.getState().tunnels, wanted, (t) => [t.id, t.label], "tunnel");
export const workspaceOf = (wanted: string) => find(useWorkspaces.getState().workspaces, wanted, (w) => [w.id, w.name], "workspace");

/** "" quer dizer nenhum. */
export const idOrNull = (wanted: string, of: (w: string) => { id: string }) => (wanted.trim() ? of(wanted).id : null);

export const hostName = (id: string | null) => (id ? (useHosts.getState().hosts.find((h) => h.id === id)?.label ?? "(deleted host)") : "this computer");

export const address = (h: Pick<Host, "username" | "hostname" | "port">) => `${h.username ? `${h.username}@` : ""}${h.hostname}:${h.port}`;

export function authFrom(a: Args): AuthMethod {
  const need = (field: string) => {
    if (!a[field]) throw new Error(`auth of type ${a.type} needs "${field}"`);
    return a[field] as string;
  };
  switch (a.type) {
    case "private_key":
      return { type: "privateKey", keyPath: need("key_path") };
    case "stored_key":
      return { type: "storedKey", keyId: keyOf(need("key")).id };
    case "identity":
      return { type: "identity", identityId: identityOf(need("identity")).id };
    default:
      return { type: a.type };
  }
}

export function authText(a: AuthMethod | null): Args | null {
  if (!a) return null;
  const { keys, identities } = useKeychain.getState();
  switch (a.type) {
    case "privateKey":
      return { type: "private_key", key_path: a.keyPath };
    case "storedKey":
      return { type: "stored_key", key: keys.find((k) => k.id === a.keyId)?.label ?? a.keyId };
    case "identity":
      return { type: "identity", identity: identities.find((i) => i.id === a.identityId)?.label ?? a.identityId };
    default:
      return { type: a.type };
  }
}

/**
 * Durante `work`, os diálogos do próprio app (senha, chave do servidor, 2FA) chamam a atenção
 * e são fechados se quem pediu desistir ou se ninguém responder: a fila não pode ficar presa.
 */
export async function withDialogs<T>(call: Call, work: () => Promise<T>): Promise<T> {
  const known = new Set(useDialogs.getState().queue.map((q) => q.id));
  const mine = () => useDialogs.getState().queue.filter((q) => !known.has(q.id));
  const drop = () => {
    const pending = mine();
    useDialogs.setState((s) => ({ queue: s.queue.filter((q) => known.has(q.id)) }));
    pending.forEach((q) => q.resolve(null));
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let asking = false;
  const watch = () => {
    const now = mine().length > 0;
    if (now && call.cancelled()) return queueMicrotask(drop);
    if (now === asking) return;
    asking = now;
    attention(now);
    clearTimeout(timer);
    if (now) timer = setTimeout(drop, 4.5 * 60 * 1000);
  };
  const off = useDialogs.subscribe(watch);
  call.onCancel(drop);
  try {
    return await work();
  } finally {
    off();
    clearTimeout(timer);
    if (asking) attention(false);
  }
}

// ---------- conexões sem terminal, para arquivos e comandos ----------

const IDLE = 5 * 60 * 1000;
const open = new Map<string, { session: Promise<string>; timer?: ReturnType<typeof setTimeout>; users: number }>();

function forget(hostId: string) {
  const c = open.get(hostId);
  open.delete(hostId);
  clearTimeout(c?.timer);
  c?.session.then((id) => sessionsApi.close(id)).catch(() => {});
}

/** Uma conexão SSH com o host: a de um terminal já aberto, ou uma própria que fecha depois de parada. */
export async function withHost<T>(host: Host, call: Call, work: (sessionId: string) => Promise<T>): Promise<T> {
  if (host.protocol === "telnet") throw new Error(`"${host.label}" uses telnet, which has no files or commands; use open_terminal and type_in_terminal`);
  if (host.protocol === "ssh") {
    const pane = useTabs.getState().tabs.flatMap((t) => t.panes).find((p) => p.status === "connected" && paneHostId(p) === host.id);
    const live = pane && terminalRegistry.get(pane.id)?.sessionId;
    if (live) return work(live);
  }
  for (let again = false; ; again = true) {
    let c = open.get(host.id);
    const reused = !!c;
    if (!c) {
      const session = withDialogs(call, () =>
        withAnswers((answers) => sessionsApi.open({ target: { type: "host", hostId: host.id }, size: { cols: 80, rows: 24 }, answers, shell: false }, () => {})),
      ).then((r) => r.sessionId);
      c = { session, users: 0 };
      open.set(host.id, c);
      session.then(() => useHosts.getState().load()).catch(() => open.delete(host.id));
    }
    clearTimeout(c.timer);
    c.users++;
    try {
      return await work(await c.session);
    } catch (e) {
      // A conexão guardada pode ter caído enquanto estava parada.
      const dead = reused && !again && /sessionNotFound|closed|disconnect|encerrad|caiu|eof/i.test(`${(e as { kind?: string })?.kind} ${message(e)}`);
      if (!dead) throw e;
      forget(host.id);
    } finally {
      c.users--;
      if (!c.users && open.get(host.id) === c) c.timer = setTimeout(() => forget(host.id), IDLE);
    }
  }
}
