import { create } from "zustand";
import { errorMessage, toAppError } from "../api/errors";
import { teamsApi } from "../api/teams";
import type { SyncReport, Team, TeamChoice } from "../api/types";
import { tr } from "../lib/i18n";
import { useHosts } from "./hostsStore";
import { useUi } from "./uiStore";
import { useKeychain, useSnippets } from "./vaultStores";

/** Como terminou a última sincronização de um cofre. */
export interface TeamStatus {
  report?: SyncReport;
  error?: string;
  /** A senha do cofre mudou e ainda não foi digitada aqui. */
  locked?: boolean;
}

interface TeamsState {
  teams: Team[];
  statuses: Record<string, TeamStatus>;
  syncing: string[];
  load: () => Promise<void>;
  sync: (id: string, choices?: Record<string, TeamChoice>, allowDeletions?: boolean) => Promise<SyncReport>;
  /** Sem perguntar nada: o que precisa de uma pessoa fica no estado, e um aviso leva até lá. */
  syncAll: () => Promise<void>;
  /** Anota o resultado de criar ou entrar, que já sincronizam. */
  joined: (report: SyncReport) => Promise<void>;
}

const reload = () =>
  Promise.all([useHosts, useKeychain, useSnippets].map((store) => store.getState().load()));

export const needsPerson = (s: TeamStatus | undefined) =>
  !!s && (!!s.locked || !!s.report?.conflicts.length || !!s.report?.askDeletions.length);

export const useTeams = create<TeamsState>((set, get) => ({
  teams: [],
  statuses: {},
  syncing: [],
  load: async () => set({ teams: await teamsApi.list() }),
  sync: async (id, choices = {}, allowDeletions = false) => {
    set({ syncing: [...get().syncing, id] });
    const note = (status: TeamStatus) => set({ statuses: { ...get().statuses, [id]: status } });
    try {
      const report = await teamsApi.sync(id, choices, allowDeletions);
      note({ report });
      if (report.received.length || report.deletedHere.length) await reload();
      return report;
    } catch (e) {
      note({ error: errorMessage(e), locked: toAppError(e).kind === "teamLocked" });
      throw e;
    } finally {
      const i = get().syncing.indexOf(id);
      set({ syncing: get().syncing.filter((_, j) => j !== i) });
      await get().load().catch(() => {});
    }
  },
  syncAll: async () => {
    for (const team of get().teams) {
      if (get().syncing.includes(team.id)) continue;
      const before = needsPerson(get().statuses[team.id]);
      // Sem rede, o erro aparece nos ajustes e a próxima vez tenta de novo.
      await get().sync(team.id).catch(() => {});
      if (!before && needsPerson(get().statuses[team.id])) {
        useUi.getState().notify(
          tr(`O cofre de equipe "${team.name}" precisa de você. Veja em Ajustes.`, `The team vault "${team.name}" needs you. See Settings.`),
          "error",
        );
      }
    }
  },
  joined: async (report) => {
    const known = new Set(get().teams.map((t) => t.id));
    await get().load();
    const added = get().teams.find((t) => !known.has(t.id));
    if (added) set({ statuses: { ...get().statuses, [added.id]: { report } } });
    await reload();
  },
}));
