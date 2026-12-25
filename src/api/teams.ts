import { call } from "./gateway";
import type { NewTeam, SyncReport, Team, TeamChoice, TeamLocation } from "./types";

export const teamsApi = {
  list: () => call<Team[]>("teams_list"),
  create: (team: NewTeam, password: string) => call<SyncReport>("team_create", { team, password }),
  join: (location: TeamLocation, password: string, group: string | null) =>
    call<SyncReport>("team_join", { location, password, group }),
  leave: (id: string) => call<void>("team_leave", { id }),
  /** Guarda a chave nova depois que alguém trocou a senha. */
  unlock: (id: string, password: string) => call<void>("team_unlock", { id, password }),
  changePassword: (id: string, password: string) => call<void>("team_change_password", { id, password }),
  sync: (id: string, choices: Record<string, TeamChoice>, allowDeletions: boolean) =>
    call<SyncReport>("team_sync", { id, choices, allowDeletions }),
};
