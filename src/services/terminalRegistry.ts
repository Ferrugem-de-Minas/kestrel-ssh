import { TerminalSession } from "./terminalSession";

/** Terminais vivos, por id de painel. Mantidos fora do estado do React de propósito. */
const sessions = new Map<string, TerminalSession>();

export const terminalRegistry = {
  create(paneId: string) {
    const s = new TerminalSession(paneId);
    sessions.set(paneId, s);
    return s;
  },
  get: (paneId: string) => sessions.get(paneId),
  all: () => [...sessions.values()],
  remove(paneId: string) {
    sessions.get(paneId)?.dispose();
    sessions.delete(paneId);
  },
};
