import { Channel } from "@tauri-apps/api/core";
import { call } from "./gateway";
import type { OpenSessionRequest, PtySize, SessionEvent } from "./types";

export const sessionsApi = {
  /** Abre a sessão; os bytes do servidor chegam pelo `channel`. Devolve o id da sessão e um aviso opcional. */
  open: (request: OpenSessionRequest, onEvent: (e: SessionEvent) => void) => {
    const channel = new Channel<SessionEvent>();
    channel.onmessage = onEvent;
    return call<{ sessionId: string; warning: string | null }>("session_open", { request, onEvent: channel });
  },
  write: (sessionId: string, data: string) => call<void>("session_write", { sessionId, data }),
  resize: (sessionId: string, size: PtySize) => call<void>("session_resize", { sessionId, size }),
  close: (sessionId: string) => call<void>("session_close", { sessionId }),
  /** O backend digita a senha guardada do host; ela nunca chega ao JavaScript. */
  sendSavedPassword: (sessionId: string) => call<boolean>("session_send_password", { sessionId }),
  detectOs: (sessionId: string) => call<string | null>("session_detect_os", { sessionId }),
  shellHistory: (sessionId: string) => call<string[]>("session_history", { sessionId }),
  /** Roda um comando na conexão da sessão, fora do terminal. */
  exec: (sessionId: string, command: string, seconds: number) =>
    call<{ stdout: string; stderr: string; status: number | null }>("session_exec", { sessionId, command, seconds }),
  serialPorts: () => call<string[]>("serial_ports"),
  answerPrompt: (id: string, answers: string[] | null) => call<void>("auth_prompt_answer", { id, answers }),
};
