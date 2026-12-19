import { TerminalSession } from "./terminalSession";

/** Terminais vivos, por id de aba. Mantidos fora do estado do React de propósito. */
const sessions = new Map<string, TerminalSession>();

export const terminalRegistry = {
  create(tabId: string) {
    const s = new TerminalSession();
    sessions.set(tabId, s);
    return s;
  },
  get: (tabId: string) => sessions.get(tabId),
  remove(tabId: string) {
    sessions.get(tabId)?.dispose();
    sessions.delete(tabId);
  },
};
