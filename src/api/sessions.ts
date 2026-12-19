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
};
