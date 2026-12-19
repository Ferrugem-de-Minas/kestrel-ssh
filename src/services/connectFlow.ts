import type { AppError } from "../api/errors";
import { sessionsApi } from "../api/sessions";
import type { Host } from "../api/types";
import { dialogs, useDialogs } from "../state/dialogsStore";
import { useHosts } from "../state/hostsStore";
import { useTabs } from "../state/tabsStore";
import { useUi } from "../state/uiStore";
import { terminalRegistry } from "./terminalRegistry";

/**
 * Casos de uso de sessão no frontend. Orquestram API + estado + diálogos;
 * os componentes só chamam estas funções.
 */

export async function openHost(host: Host) {
  const tabId = useTabs.getState().add(host.id, host.label);
  const session = terminalRegistry.create(tabId);
  await session.mounted;
  await connectTab(tabId, host);
}

export async function reconnectTab(tabId: string) {
  const tab = useTabs.getState().tabs.find((t) => t.id === tabId);
  const host = useHosts.getState().hosts.find((h) => h.id === tab?.hostId);
  if (!tab || !host) return;
  await connectTab(tabId, host);
}

export async function closeTab(tabId: string) {
  const session = terminalRegistry.get(tabId);
  await session?.disconnect();
  terminalRegistry.remove(tabId);
  useTabs.getState().close(tabId);
}

export async function sendToActiveTab(text: string) {
  const { activeId } = useTabs.getState();
  const session = activeId ? terminalRegistry.get(activeId) : undefined;
  if (!session?.sessionId) throw new Error("Nenhuma aba conectada");
  await session.send(text);
  session.focus();
}

async function connectTab(tabId: string, host: Host) {
  const session = terminalRegistry.get(tabId);
  if (!session) return;
  const { patch } = useTabs.getState();
  patch(tabId, { status: "connecting", error: null });
  session.info(`Conectando a ${host.username}@${host.hostname}:${host.port}…`);

  session.onEnded = (reason, exitStatus) => {
    patch(tabId, { status: "closed", sessionId: null });
    const detail = reason ?? (exitStatus != null ? `código ${exitStatus}` : "");
    session.info(`\r\nSessão encerrada${detail ? ` (${detail})` : ""}.`);
  };

  const fail = (message: string) => {
    patch(tabId, { status: "error", error: message });
    session.info(`\x1b[31m${message}\x1b[0m`);
  };

  let secret: string | null = null;
  let remember = false;
  let acceptFingerprint: string | null = null;
  let askedSecret = false;

  // Algumas voltas: confiar na chave do servidor, pedir senha, tentar de novo.
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      const { sessionId, warning } = await sessionsApi.open(
        { hostId: host.id, size: session.size(), secret, rememberSecret: remember, acceptFingerprint },
        session.handleEvent,
      );
      session.sessionId = sessionId;
      patch(tabId, { status: "connected", sessionId });
      if (remember) await useHosts.getState().refresh();
      if (warning) useUi.getState().notify(warning, "error");
      session.focus();
      return;
    } catch (e) {
      const err = e as AppError;
      switch (err.kind) {
        case "hostKeyUnknown": {
          const ok = await useDialogs.getState().request<boolean | null>({
            type: "trustHostKey",
            host: err.host,
            port: err.port,
            algorithm: err.algorithm,
            fingerprint: err.fingerprint,
          });
          if (!ok) return fail("Conexão cancelada: a chave do servidor não foi aprovada.");
          acceptFingerprint = err.fingerprint;
          continue;
        }
        case "hostKeyChanged": {
          await useDialogs.getState().request({
            type: "hostKeyChanged",
            host: err.host,
            port: err.port,
            algorithm: err.algorithm,
            fingerprint: err.fingerprint,
          });
          return fail(err.message);
        }
        case "secretRequired":
        case "authFailed": {
          // Com chave privada, senha errada não se resolve pedindo passphrase de novo.
          if (err.kind === "authFailed" && host.auth.type !== "password") return fail(err.message);
          const answer = await dialogs.askSecret(
            host.label,
            host.auth.type === "privateKey",
            err.kind === "authFailed" || askedSecret,
          );
          if (!answer) return fail("Conexão cancelada.");
          secret = answer.secret;
          remember = answer.remember;
          askedSecret = true;
          continue;
        }
        default:
          return fail(err.message);
      }
    }
  }
  fail("Não foi possível conectar depois de várias tentativas.");
}
