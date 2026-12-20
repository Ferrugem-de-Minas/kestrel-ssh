import { tr } from "../lib/i18n";
import { listen } from "@tauri-apps/api/event";
import { errorMessage, toAppError, type AppError } from "../api/errors";
import { keychainApi } from "../api/keychain";
import { sessionsApi } from "../api/sessions";
import { tunnelsApi } from "../api/tunnels";
import type { AuthPrompt, ConnectAnswers, Host, SessionTarget, Snippet, WorkspaceTemplate } from "../api/types";
import { quickLabel } from "../lib/quickConnect";
import { fillSnippet, snippetVars } from "../lib/snippetVars";
import { dialogs, useDialogs } from "../state/dialogsStore";
import { findHost, useHosts } from "../state/hostsStore";
import { useSettings } from "../state/settingsStore";
import { findPane, newPane, paneHostId, tabTitle, useTabs, type Pane, type Tab } from "../state/tabsStore";
import { useUi } from "../state/uiStore";
import { useKeychain, useTunnels } from "../state/vaultStores";
import { terminalRegistry } from "./terminalRegistry";

/**
 * Casos de uso de sessão no frontend. Orquestram API + estado + diálogos;
 * os componentes só chamam estas funções.
 */

/**
 * Repete `attempt` enquanto o backend pedir algo que o usuário pode responder:
 * confiar numa chave de servidor, digitar senha ou passphrase (do destino ou de um salto).
 */
export async function withAnswers<T>(attempt: (answers: ConnectAnswers) => Promise<T>): Promise<T> {
  const answers: ConnectAnswers = { secrets: {}, acceptFingerprints: [] };
  for (let i = 0; ; i++) {
    try {
      return await attempt(answers);
    } catch (e) {
      const err = toAppError(e);
      if (i >= 12 || !(await resolveProblem(err, answers))) throw err;
    }
  }
}

const cancelled = (message: string): AppError => ({ kind: "cancelled", message });

/** Devolve `true` se vale tentar de novo com as novas respostas. */
async function resolveProblem(err: AppError, answers: ConnectAnswers): Promise<boolean> {
  switch (err.kind) {
    case "hostKeyUnknown": {
      const { host, port, algorithm, fingerprint } = err;
      // Outra conexão simultânea pode ter aprovado esta chave enquanto esperávamos.
      const ok = await useDialogs
        .getState()
        .request<boolean | null>({ type: "trustHostKey", host, port, algorithm, fingerprint });
      if (!ok) throw cancelled(tr("Conexão cancelada: a chave do servidor não foi aprovada.", "Connection canceled: the server key was not approved."));
      answers.acceptFingerprints.push(fingerprint);
      return true;
    }
    case "hostKeyChanged": {
      const { host, port, algorithm, fingerprint } = err;
      await useDialogs.getState().request({ type: "hostKeyChanged", host, port, algorithm, fingerprint });
      return false;
    }
    case "secretRequired":
    case "authFailed": {
      // Uma chave recusada não se resolve digitando nada.
      if (err.kind === "authFailed" && !err.withPassword) return false;
      const isPassphrase = err.kind === "secretRequired" && err.passphrase;
      const retry = err.kind === "authFailed" || err.hostId in answers.secrets;
      const answer = await dialogs.askSecret(err.label, isPassphrase, retry);
      if (!answer) throw cancelled(tr("Conexão cancelada.", "Connection canceled."));
      answers.secrets[err.hostId] = { value: answer.secret, remember: answer.remember };
      return true;
    }
    default:
      return false;
  }
}

/** Mostra as perguntas que o servidor faz durante o login (código de 2FA, por exemplo). */
export function listenAuthPrompts() {
  return listen<AuthPrompt>("auth-prompt", async ({ payload: p }) => {
    const r = await dialogs.askForm(
      p.title || tr("O servidor pede uma confirmação", "The server asks for confirmation"),
      p.fields.map((f, i) => ({ name: String(i), label: f.label.replace(/:\s*$/, "") || tr("Resposta", "Answer"), secret: !f.echo })),
      { message: [p.host, p.instructions].filter(Boolean).join("\n"), submitLabel: tr("Continuar", "Continue") },
    );
    await sessionsApi.answerPrompt(p.id, r ? p.fields.map((_, i) => r[i] ?? "") : null).catch(() => {});
  });
}

// ---- Abas e painéis ----

/** Cria o terminal do painel e conecta assim que ele aparece na tela. */
function start(pane: Pane) {
  const session = terminalRegistry.create(pane.id);
  return session.mounted.then(() => connectPane(pane.id));
}

function openPanes(panes: Pane[], extra?: Partial<Pick<Tab, "name" | "layout">>) {
  // O terminal precisa existir antes de o React montar o <div> dele.
  const ready = panes.map(start);
  useTabs.getState().openTab(panes, extra);
  return Promise.all(ready);
}

export const openHost = (host: Host, command: string | null = null) =>
  openPanes([newPane({ type: "host", hostId: host.id }, host.label, command)]);

export const openLocal = () => openPanes([newPane({ type: "local" }, tr("Terminal local", "Local terminal"))]);

export const openSerial = (path: string, baudRate: number) =>
  openPanes([newPane({ type: "serial", path, baudRate }, path.split("/").pop() ?? path)]);

export const openQuick = (target: Extract<SessionTarget, { type: "quick" }>) =>
  openPanes([newPane(target, quickLabel(target))]);

/** Vários hosts numa aba só, lado a lado. */
export function openTogether(hosts: Host[], name: string | null = null, command: string | null = null) {
  const panes = hosts.map((h) => newPane({ type: "host", hostId: h.id }, h.label, command));
  if (panes.length) return openPanes(panes, { name });
}

export function openWorkspace(w: WorkspaceTemplate) {
  const panes = w.panes.flatMap((p) => {
    const host = findHost(p.hostId);
    if (p.hostId && !host) return [];
    const target: SessionTarget = host ? { type: "host", hostId: host.id } : { type: "local" };
    return [newPane(target, p.title ?? host?.label ?? tr("Terminal local", "Local terminal"), p.command)];
  });
  if (panes.length < w.panes.length) {
    useUi.getState().notify(tr("Alguns hosts deste workspace não existem mais e foram ignorados.", "Some hosts in this workspace no longer exist and were skipped."), "error");
  }
  if (panes.length) return openPanes(panes, { name: w.name, layout: w.layout });
}

/** Abre outro terminal igual ao painel: ao lado dele ou em outra aba. */
export function duplicatePane(paneId: string, where: "split" | "tab") {
  const found = findPane(paneId);
  if (!found) return;
  const { pane, tab } = found;
  const copy = newPane(pane.target, pane.title, pane.command);
  if (where === "tab") return openPanes([copy]);
  const ready = start(copy);
  useTabs.getState().addPane(tab.id, copy);
  return ready;
}

export function splitWithHost(tabId: string, host: Host) {
  const pane = newPane({ type: "host", hostId: host.id }, host.label);
  const ready = start(pane);
  useTabs.getState().addPane(tabId, pane);
  return ready;
}

export async function closePane(paneId: string) {
  const session = terminalRegistry.get(paneId);
  useTabs.getState().removePane(paneId);
  await session?.disconnect();
  terminalRegistry.remove(paneId);
}

/** Fecha a aba; pergunta antes se houver algo conectado e a preferência estiver ligada. */
export async function closeTab(tab: Tab) {
  const live = tab.panes.filter((p) => p.status === "connected").length;
  if (live && useSettings.getState().confirmClose) {
    const ok = await dialogs.confirm(
      tr("Fechar a aba", "Close the tab"),
      live === 1
        ? tr(`"${tabTitle(tab)}" ainda está conectado. O que estiver rodando nele será interrompido.`, `"${tabTitle(tab)}" is still connected. Whatever is running in it will be interrupted.`)
        : tr(`${live} terminais ainda estão conectados. O que estiver rodando neles será interrompido.`, `${live} terminals are still connected. Whatever is running in them will be interrupted.`),
      { confirmLabel: tr("Fechar", "Close") },
    );
    if (!ok) return;
  }
  await Promise.all(tab.panes.map((p) => closePane(p.id)));
}

export async function connectPane(paneId: string) {
  const session = terminalRegistry.get(paneId);
  const pane = findPane(paneId)?.pane;
  if (!session || !pane) return;
  const { patchPane } = useTabs.getState();
  const { notify } = useUi.getState();
  patchPane(paneId, { status: "connecting", error: null });
  session.tracker.reset();
  if (pane.target.type !== "local") session.info(tr(`Conectando a ${pane.title}…`, `Connecting to ${pane.title}…`));

  session.onEnded = (reason, exitStatus) => {
    patchPane(paneId, { status: "closed", sessionId: null });
    // Um `exit` normal fecha o painel local, como em qualquer terminal.
    if (pane.target.type === "local" && exitStatus === 0) {
      closePane(paneId);
      return;
    }
    const detail = reason ?? (exitStatus != null ? tr(`código ${exitStatus}`, `code ${exitStatus}`) : "");
    session.info(tr(`\r\nSessão encerrada${detail ? ` (${detail})` : ""}.`, `\r\nSession ended${detail ? ` (${detail})` : ""}.`));
  };

  // Se o shell terminar antes de `open` responder, o fim não pode ser esquecido.
  let ended = false;
  try {
    const { sessionId, warning } = await withAnswers((answers) =>
      sessionsApi.open(
        {
          target: pane.target,
          size: session.size(),
          answers,
          shell: true,
          command: pane.command,
          record: useSettings.getState().recordSessions,
        },
        (ev) => {
          if (ev.type === "ended") ended = true;
          session.handleEvent(ev);
        },
      ),
    );
    if (terminalRegistry.get(paneId) !== session) {
      // O painel foi fechado enquanto conectava.
      await sessionsApi.close(sessionId).catch(() => {});
      return;
    }
    if (ended) return;
    session.sessionId = sessionId;
    patchPane(paneId, { status: "connected", sessionId });
    // O terminal pode ter mudado de tamanho durante a conexão.
    sessionsApi.resize(sessionId, session.size()).catch(() => {});
    if (warning) notify(warning, "error");
    const tab = findPane(paneId)?.tab;
    if (tab?.activePaneId === paneId && tab.id === useTabs.getState().activeId) session.focus();
    await afterConnect(paneId, pane);
  } catch (e) {
    const message = errorMessage(e);
    patchPane(paneId, { status: "error", error: message });
    session.info(`\x1b[31m${message}\x1b[0m`);
  }
}

/** Extras que não podem atrapalhar a sessão: sistema do servidor e histórico do shell. */
async function afterConnect(paneId: string, pane: Pane) {
  const session = terminalRegistry.get(paneId);
  const id = session?.sessionId;
  if (!session || !id || pane.target.type === "local" || pane.target.type === "serial") return;
  const host = findHost(paneHostId(pane));
  if (host && host.protocol !== "ssh") return;
  if (!host?.os) await sessionsApi.detectOs(id).catch(() => {});
  if (useSettings.getState().autocomplete) {
    session.remoteHistory = await sessionsApi.shellHistory(id).catch(() => []);
  }
  if (host) await useHosts.getState().load().catch(() => {});
}

// ---- Snippets ----

/** Pergunta as variáveis do snippet. `null` se o usuário cancelar. */
export async function prepareSnippet(s: Snippet): Promise<string | null> {
  const vars = snippetVars(s.command);
  if (vars.length === 0) return s.command;
  const values = await dialogs.askForm(
    s.name,
    vars.map((v) => ({ name: v.name, label: v.name, initial: v.initial })),
    { submitLabel: tr("Continuar", "Continue") },
  );
  return values && fillSnippet(s.command, values);
}

/** No terminal ativo (e nos outros painéis, se o broadcast estiver ligado). */
export async function runSnippetHere(s: Snippet, execute: boolean) {
  const { tabs, activeId } = useTabs.getState();
  const tab = tabs.find((t) => t.id === activeId);
  const session = tab && terminalRegistry.get(tab.activePaneId);
  if (!session?.sessionId) {
    useUi.getState().notify(tr("Nenhum terminal conectado.", "No connected terminals."), "error");
    return;
  }
  const command = await prepareSnippet(s);
  if (command === null) return;
  session.input(command.replace(/\r?\n/g, "\r").trimEnd() + (execute ? "\r" : ""));
  session.focus();
}

/** Abre os hosts escolhidos numa aba dividida e roda o snippet em cada um. */
export async function runSnippetOnHosts(s: Snippet) {
  const ids = await dialogs.pickHosts(tr(`Executar "${s.name}" em`, `Run "${s.name}" on`), tr("Executar", "Run"), s.hostIds);
  if (!ids?.length) return;
  const command = await prepareSnippet(s);
  if (command === null) return;
  const hosts = ids.map(findHost).filter((h): h is Host => !!h);
  await openTogether(hosts, s.name, command.replace(/\r?\n/g, "\r"));
}

// ---- Túneis e chaves ----

export async function startTunnel(id: string) {
  const { setStarting, refresh } = useTunnels.getState();
  const { notify } = useUi.getState();
  setStarting(id, true);
  try {
    const warning = await withAnswers((answers) => tunnelsApi.start(id, answers));
    if (warning) notify(warning, "error");
  } catch (e) {
    notify(errorMessage(e), "error");
  } finally {
    setStarting(id, false);
    await refresh().catch(() => {});
  }
}

export async function stopTunnel(id: string) {
  await tunnelsApi.stop(id).catch(() => {});
  await useTunnels.getState().refresh();
}

/** Põe a chave pública no `authorized_keys` de um host escolhido. */
export async function installKey(keyId: string, label: string) {
  const ids = await dialogs.pickHosts(tr(`Instalar "${label}" em`, `Install "${label}" on`), tr("Instalar", "Install"), [], true);
  const host = findHost(ids?.[0]);
  if (!host) return;
  const { notify } = useUi.getState();
  try {
    await withAnswers((answers) => keychainApi.install(keyId, host.id, answers));
    await useHosts.getState().load();
    notify(tr(`"${label}" já pode entrar em ${host.label}.`, `"${label}" can now log in to ${host.label}.`));
  } catch (e) {
    notify(errorMessage(e), "error");
  }
}

/** O host tem uma senha de conta guardada, que dá para oferecer ao `sudo`? */
export function hasSavedPassword(hostId: string | null): boolean {
  const host = findHost(hostId);
  if (!host) return false;
  const auth = host.auth;
  if (auth.type === "password") return host.hasSavedSecret;
  if (auth.type !== "identity") return false;
  const identity = useKeychain.getState().identities.find((i) => i.id === auth.identityId);
  return !!identity && !identity.keyId && identity.hasPassword;
}
