import { sessionsApi } from "../api/sessions";
import type { Host } from "../api/types";
import { matches } from "../lib/format";
import { tr } from "../lib/i18n";
import { parseQuickConnect, quickLabel } from "../lib/quickConnect";
import { fillSnippet, snippetVars } from "../lib/snippetVars";
import { closePane, connectPane, duplicatePane, openHost, openLocal, openQuick, openSerial, openTogether, splitWithHost } from "../services/connectFlow";
import { terminalRegistry } from "../services/terminalRegistry";
import { useHistory } from "../state/historyStore";
import { findPane, tabTitle, useTabs, type Tab } from "../state/tabsStore";
import { find, hideText, message, type Call, type Handler } from "./bridge";
import { address, hostName, hostOf, hostsOf, snippetOf, withDialogs, withHost } from "./common";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const tabs = () => useTabs.getState().tabs;
const tabOf = (wanted: string) => find(tabs(), wanted, (t) => [t.id, tabTitle(t)], "tab");

function paneOf(wanted?: string) {
  const { activeId } = useTabs.getState();
  const id = wanted ?? tabs().find((t) => t.id === activeId)?.activePaneId;
  if (!id) throw new Error("there are no open terminals; use open_terminal");
  const all = tabs().flatMap((t) => t.panes);
  const pane = find(all, id, (p) => [p.id, p.title], "terminal");
  return { ...findPane(pane.id)!, session: terminalRegistry.get(pane.id)! };
}

const paneText = (p: Tab["panes"][number]) =>
  `${p.id} "${p.title}" ${p.status}${p.error ? `: ${hideText(p.error)}` : ""}`;
const tabText = (t: Tab) =>
  `${t.id} "${tabTitle(t)}"${t.id === useTabs.getState().activeId ? " (active)" : ""} layout ${t.layout}${t.broadcast ? ", broadcast on" : ""}\n${t.panes.map((p) => `  ${paneText(p)}`).join("\n")}`;

/** As linhas do terminal, com as quebradas pela largura juntas de novo. */
function read(paneId: string, lines: number, search?: string): string {
  const buffer = terminalRegistry.get(paneId)!.term.buffer.active;
  const out: string[] = [];
  for (let y = 0; y < buffer.length; y++) {
    const line = buffer.getLine(y);
    if (!line) continue;
    const text = line.translateToString(true);
    if (line.isWrapped && out.length) out[out.length - 1] += text;
    else out.push(text);
  }
  while (out.length && !out[out.length - 1].trim()) out.pop();
  const found = search ? out.filter((l) => l.toLowerCase().includes(search.toLowerCase())) : out;
  return hideText(found.slice(-lines).join("\n")) || "(empty)";
}

/** Espera a saída parar de mudar. */
async function quiet(paneId: string, seconds: number, call: Call) {
  const term = terminalRegistry.get(paneId)?.term;
  if (!term) return;
  let last = Date.now();
  const off = term.onWriteParsed(() => (last = Date.now()));
  const until = Date.now() + seconds * 1000;
  // Um servidor distante demora a dar o primeiro eco.
  await sleep(Math.min(400, seconds * 1000));
  while (Date.now() < until && Date.now() - last < 800 && !call.cancelled()) await sleep(100);
  off.dispose();
}

async function opened(call: Call, label: string, start: () => unknown): Promise<string> {
  const before = new Set(tabs().flatMap((t) => t.panes.map((p) => p.id)));
  await withDialogs(call, async () => start());
  const mine = tabs().flatMap((t) => t.panes).filter((p) => !before.has(p.id));
  call.done(label);
  await Promise.all(mine.filter((p) => p.status === "connected").map((p) => quiet(p.id, 4, call)));
  const { activeId } = useTabs.getState();
  return mine.map((p) => `${paneText(p)}\n${read(p.id, 15)}`).join("\n\n") + `\n\nTab: ${activeId}`;
}

const KEYS: Record<string, string> = {
  enter: "\r",
  tab: "\t",
  escape: "\x1b",
  up: "\x1b[A",
  down: "\x1b[B",
  right: "\x1b[C",
  left: "\x1b[D",
  "ctrl-c": "\x03",
  "ctrl-d": "\x04",
  "ctrl-z": "\x1a",
  "ctrl-l": "\x0c",
};

function live(wanted?: string) {
  const found = paneOf(wanted);
  if (!found.session?.sessionId) throw new Error(`"${found.pane.title}" is not connected (${found.pane.status}); use reconnect_terminal`);
  return found;
}

const whereText = (t: { tab: Tab; pane: Tab["panes"][number] }) =>
  t.tab.broadcast && t.tab.panes.length > 1
    ? tr(`Vai para os ${t.tab.panes.length} terminais da aba: ${t.tab.panes.map((p) => p.title).join(", ")}`, `Goes to the ${t.tab.panes.length} terminals of the tab: ${t.tab.panes.map((p) => p.title).join(", ")}`)
    : t.pane.title;

export function startupWarning(hosts: Host[], command: string | null, call: Call) {
  return command
    ? call.confirm(tr("Abrir e rodar este comando?", "Open and run this command?"), [command, ...hosts.map((h) => `${h.label} · ${address(h)}`)], tr("Rodar", "Run"))
    : Promise.resolve();
}

export const terminalTools: Record<string, Handler> = {
  list_terminals: async () => tabs().map(tabText).join("\n") || "There are no open terminals.",

  open_terminal: async (a, call) => {
    const ways = [a.hosts?.length, a.address, a.local, a.serial_port].filter(Boolean).length;
    if (ways !== 1) throw new Error('use one of "hosts", "address", "local" or "serial_port"');
    const command: string | null = a.command || null;
    const into = a.tab ? tabOf(a.tab) : null;
    if (a.hosts) {
      const hosts = hostsOf(a.hosts);
      const names = hosts.map((h) => h.label).join(", ");
      if (into && command) throw new Error('"command" does not work with "tab"; use type_in_terminal afterwards');
      await startupWarning(hosts, command, call);
      return opened(call, tr(`Terminal aberto em ${names}`, `Terminal opened on ${names}`), () =>
        into ? Promise.all(hosts.map((h) => splitWithHost(into.id, h))) : hosts.length === 1 ? openHost(hosts[0], command) : openTogether(hosts, null, command),
      );
    }
    if (into) throw new Error('"tab" only works with "hosts"');
    if (command) throw new Error('"command" only works with "hosts"; use type_in_terminal afterwards');
    if (a.address) {
      const target = parseQuickConnect(a.address);
      if (!target) throw new Error('"address" must be like user@host or user@host:port');
      await call.confirm(tr(`Conectar a ${quickLabel(target)}?`, `Connect to ${quickLabel(target)}?`), [], tr("Conectar", "Connect"));
      return opened(call, tr(`Terminal aberto em ${quickLabel(target)}`, `Terminal opened on ${quickLabel(target)}`), () => openQuick(target));
    }
    if (a.serial_port) return opened(call, tr(`Porta ${a.serial_port} aberta`, `Port ${a.serial_port} opened`), () => openSerial(a.serial_port, a.baud_rate ?? 115200));
    return opened(call, tr("Terminal local aberto", "Local terminal opened"), openLocal);
  },

  read_terminal: async (a) => {
    const { pane } = paneOf(a.terminal);
    return `${paneText(pane)}\n${read(pane.id, a.lines ?? 60, a.search)}`;
  },

  type_in_terminal: async (a, call) => {
    if (!a.text && !a.key) throw new Error('missing "text" or "key"');
    const t = live(a.terminal);
    const enter = a.enter ?? !!a.text;
    await call.confirm(
      tr("Digitar isto no terminal?", "Type this in the terminal?"),
      [whereText(t), [a.text, a.key && `<${a.key}>`, enter && a.key !== "enter" && "<enter>"].filter(Boolean).join(" ")],
      tr("Digitar", "Type"),
    );
    const { session, pane } = live(t.pane.id);
    if (a.text) session.input(a.text.replace(/\r?\n/g, "\r"));
    if (a.key) session.input(KEYS[a.key]);
    if (enter && a.key !== "enter") session.input("\r");
    call.done(tr(`Digitado em ${pane.title}: ${hideText(a.text ?? a.key)}`, `Typed in ${pane.title}: ${hideText(a.text ?? a.key)}`));
    await quiet(pane.id, a.wait_seconds ?? 10, call);
    return findPane(pane.id) ? read(pane.id, 60) : "the terminal was closed";
  },

  type_saved_password: async (a, call) => {
    const t = live(a.terminal);
    await call.confirm(tr("Digitar a senha guardada neste terminal?", "Type the saved password in this terminal?"), [t.pane.title], tr("Digitar", "Type"));
    if (!(await sessionsApi.sendSavedPassword(live(t.pane.id).session.sessionId!))) throw new Error("this host has no saved password");
    call.done(tr(`Senha guardada digitada em ${t.pane.title}`, `Saved password typed in ${t.pane.title}`));
    await quiet(t.pane.id, 5, call);
    return read(t.pane.id, 20);
  },

  reconnect_terminal: async (a, call) => {
    const { pane, session } = paneOf(a.terminal);
    if (session.sessionId) return `"${pane.title}" is already connected`;
    await startupWarning([], pane.command, call);
    await withDialogs(call, () => connectPane(pane.id));
    call.done(tr(`${pane.title} reconectado`, `${pane.title} reconnected`));
    await quiet(pane.id, 4, call);
    return `${paneText(findPane(pane.id)?.pane ?? pane)}\n${read(pane.id, 15)}`;
  },

  close_terminals: async (a, call) => {
    const panes = [...(a.terminals ?? []).map((id: string) => paneOf(id).pane), ...(a.tabs ?? []).flatMap((id: string) => tabOf(id).panes)];
    const list = [...new Map(panes.map((p) => [p.id, p])).values()];
    if (!list.length) throw new Error('missing "terminals" or "tabs"');
    const busy = list.filter((p) => p.status === "connected");
    if (busy.length) {
      await call.confirm(
        tr("Fechar estes terminais?", "Close these terminals?"),
        [...busy.map((p) => p.title), tr("O que estiver rodando neles será interrompido.", "Whatever is running in them will be interrupted.")],
        tr("Fechar", "Close"),
      );
    }
    await Promise.all(list.map((p) => closePane(p.id)));
    call.done(tr(`Fechado: ${list.map((p) => p.title).join(", ")}`, `Closed: ${list.map((p) => p.title).join(", ")}`));
    return `closed ${list.length} terminal(s)`;
  },

  arrange_tabs: async (a, call) => {
    const tab = tabOf(a.tab);
    const { patchTab, moveTab, mergeTab, detachPane, activate } = useTabs.getState();
    const inTab = (id: string) => find(tab.panes, id, (p) => [p.id, p.title], "terminal in this tab").id;
    if (a.broadcast && !tab.broadcast) {
      await call.confirm(
        tr("Digitar em todos os terminais desta aba ao mesmo tempo?", "Type in all the terminals of this tab at the same time?"),
        tab.panes.map((p) => p.title),
        tr("Ligar", "Turn on"),
      );
    }
    const patch = {
      ...(a.name !== undefined && { name: a.name.trim() || null }),
      ...(a.layout && { layout: a.layout }),
      ...(a.broadcast !== undefined && { broadcast: a.broadcast }),
    };
    if (Object.keys(patch).length) {
      const before = { name: tab.name, layout: tab.layout, broadcast: tab.broadcast };
      patchTab(tab.id, patch);
      call.done(tr(`Aba "${tabTitle(tab)}" ajustada`, `Tab "${tabTitle(tab)}" changed`), async () => {
        const open = tabs().some((t) => t.id === tab.id);
        patchTab(tab.id, before);
        return open;
      });
    }
    if (a.position) moveTab(tabs().findIndex((t) => t.id === tab.id), Math.min(a.position, tabs().length) - 1);
    if (a.duplicate_terminal) await withDialogs(call, async () => duplicatePane(inTab(a.duplicate_terminal), "split"));
    if (a.detach_terminal) detachPane(inTab(a.detach_terminal));
    if (a.merge_into) mergeTab(tab.id, tabOf(a.merge_into).id);
    if (a.focus) activate(a.merge_into ? tabOf(a.merge_into).id : tab.id);
    return tabs().map(tabText).join("\n");
  },

  run_command: async (a, call) => {
    const hosts = hostsOf(a.hosts);
    await call.confirm(
      hosts.length === 1 ? tr(`Rodar em "${hosts[0].label}"?`, `Run on "${hosts[0].label}"?`) : tr(`Rodar em ${hosts.length} hosts?`, `Run on ${hosts.length} hosts?`),
      [a.command, ...hosts.map((h) => `${h.label} · ${address(h)}`)],
      tr("Rodar", "Run"),
    );
    // Um de cada vez para conectar (podem pedir senha); juntos para rodar.
    const results = await Promise.all(
      hosts.map((h) =>
        withHost(h, call, (id) => sessionsApi.exec(id, a.command, a.timeout_seconds ?? 60)).then(
          (r) => [`exit code ${r.status ?? "unknown"}`, r.stdout && hideText(r.stdout.trimEnd()), r.stderr && `stderr:\n${hideText(r.stderr.trimEnd())}`].filter(Boolean).join("\n"),
          (e) => `failed: ${hideText(message(e))}`,
        ),
      ),
    );
    call.done(tr(`Em ${hosts.map((h) => h.label).join(", ")}: ${hideText(a.command)}`, `On ${hosts.map((h) => h.label).join(", ")}: ${hideText(a.command)}`));
    return hosts.map((h, i) => (hosts.length > 1 ? `## ${h.label}\n${results[i]}` : results[i])).join("\n\n");
  },

  run_snippet: async (a, call) => {
    const s = snippetOf(a.snippet);
    if (!!a.terminal === !!a.hosts?.length) throw new Error('use "terminal" or "hosts"');
    const vars = snippetVars(s.command);
    const given = a.variables ?? {};
    const unknown = Object.keys(given).find((k) => !vars.some((v) => v.name === k));
    if (unknown) throw new Error(`the snippet has no variable "${unknown}"; it has: ${vars.map((v) => v.name).join(", ") || "none"}`);
    const missing = vars.filter((v) => given[v.name] === undefined && !v.initial).map((v) => v.name);
    if (missing.length) throw new Error(`missing in "variables": ${missing.join(", ")}`);
    const command = fillSnippet(s.command, Object.fromEntries(vars.map((v) => [v.name, String(given[v.name] ?? v.initial)])));
    if (a.terminal) return terminalTools.type_in_terminal({ terminal: a.terminal, text: command.trimEnd() }, call);
    const hosts = hostsOf(a.hosts);
    await startupWarning(hosts, command, call);
    return opened(call, tr(`Snippet "${s.name}" em ${hosts.map((h) => h.label).join(", ")}`, `Snippet "${s.name}" on ${hosts.map((h) => h.label).join(", ")}`), () => openTogether(hosts, s.name, command.replace(/\r?\n/g, "\r")));
  },

  list_serial_ports: async () => (await sessionsApi.serialPorts()).join("\n") || "There are no serial ports.",

  view_command_history: async (a) => {
    const host = a.host && hostOf(a.host).id;
    const items = useHistory.getState().items.filter((i) => (!host || i.hostId === host) && matches(a.search ?? "", i.command));
    return items.slice(0, a.limit ?? 100).map((i) => `${new Date(i.at).toISOString().slice(0, 16)} ${hostName(i.hostId)}: ${hideText(i.command)}`).join("\n") || "No commands found.";
  },

  clear_command_history: async (_, call) => {
    const { items, clear } = useHistory.getState();
    await call.confirm(tr("Limpar o histórico de comandos?", "Clear the command history?"), [tr(`${items.length} comandos`, `${items.length} commands`)], tr("Limpar", "Clear"));
    clear();
    call.done(tr("Histórico de comandos limpo", "Command history cleared"), async () => {
      useHistory.setState((s) => ({ items: [...s.items, ...items].slice(0, 1000) }));
      return true;
    });
    return "cleared";
  },
};

export { opened, tabOf };
