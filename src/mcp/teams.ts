/** Cofres de equipe. A senha do cofre é digitada na janela, nunca passa pelo Claude. */
import { errorMessage, toAppError } from "../api/errors";
import { teamsApi } from "../api/teams";
import type { SyncReport, Team, TeamChoice, TeamLocation } from "../api/types";
import { tr } from "../lib/i18n";
import { useTeams } from "../state/teamsStore";
import { absolute, find, show, type Args, type Call, type Handler } from "./bridge";

const load = () => useTeams.getState().load();
const teamOf = async (key: string): Promise<Team> => {
  await load();
  return find(useTeams.getState().teams, key, (t) => [t.id, t.name], "team vault");
};
const place = (l: TeamLocation) => (l.type === "git" ? l.url : l.path);

function locationOf(a: Args): TeamLocation {
  if (!a.folder === !a.git_url) throw new Error('give either "folder" or "git_url"');
  return a.folder ? { type: "folder", path: absolute(a.folder) } : { type: "git", url: a.git_url };
}

const reportText = (r: SyncReport) =>
  r.askDeletions.length
    ? show({ nothing_changed_yet: `syncing would delete ${r.askDeletions.length} items; call sync_team_vault with allow_deletions if the user wants that`, would_delete: r.askDeletions })
    : show({
        sent: r.sent,
        received: r.received,
        deleted_here: r.deletedHere,
        deleted_from_the_vault: r.deletedThere,
        conflicts: r.conflicts.map((c) => ({
          item: c.item,
          name: c.label,
          kind: c.kind,
          here: c.deletedHere ? "deleted" : "changed",
          in_the_vault: c.deletedThere ? "deleted" : "changed",
        })),
        warnings: r.warnings,
      });

const newPassword = async (call: Call, title: string, items: string[], yes: string) => {
  const typed = await call.ask(title, items, yes, [
    { key: "a", label: tr("Senha do cofre (ao menos 12 caracteres)", "Vault password (at least 12 characters)"), secret: true },
    { key: "b", label: tr("Repita a senha", "Repeat the password"), secret: true },
  ]);
  if (typed.a !== typed.b) throw new Error("the two passwords the user typed are different; nothing was done");
  return typed.a;
};

export const teamTools: Record<string, Handler> = {
  list_team_vaults: async () => {
    await load();
    const { teams, statuses } = useTeams.getState();
    if (!teams.length) return "this computer is not in any team vault";
    return show(
      teams.map((t) => ({
        id: t.id,
        name: t.name,
        group: t.group,
        [t.location.type === "git" ? "git_url" : "folder"]: place(t.location),
        shares_passwords: t.secrets ? "yes" : "no",
        last_sync: t.lastSync ? new Date(t.lastSync * 1000).toISOString() : "never",
        last_error: statuses[t.id]?.error,
        conflicts: statuses[t.id]?.report?.conflicts.length || undefined,
      })),
    );
  },

  create_team_vault: async (a, call) => {
    const location = locationOf(a);
    const secrets = a.share_passwords ?? true;
    const password = await newPassword(
      call,
      tr(`Criar o cofre de equipe "${a.name}"?`, `Create the team vault "${a.name}"?`),
      [
        place(location),
        tr(`Todos os hosts do grupo "${a.group}" vão para lá, cifrados`, `All hosts of the group "${a.group}" go there, encrypted`),
        secrets
          ? tr("Com as senhas e chaves privadas deles", "With their passwords and private keys")
          : tr("Sem senhas nem chaves privadas", "Without passwords or private keys"),
      ],
      tr("Criar cofre", "Create vault"),
    );
    const r = await teamsApi.create({ name: a.name, location, group: a.group, secrets }, password);
    await useTeams.getState().joined(r);
    call.done(tr(`Cofre de equipe "${a.name}" criado`, `Team vault "${a.name}" created`));
    return reportText(r);
  },

  join_team_vault: async (a, call) => {
    const location = locationOf(a);
    const typed = await call.ask(
      tr("Entrar neste cofre de equipe?", "Join this team vault?"),
      [place(location), tr("Os hosts dele passam a sincronizar com este computador.", "Its hosts start syncing with this computer.")],
      tr("Entrar", "Join"),
      [{ key: "a", label: tr("Senha do cofre", "Vault password"), secret: true }],
    );
    const r = await teamsApi.join(location, typed.a, a.group ?? null);
    await useTeams.getState().joined(r);
    call.done(tr("Entrou num cofre de equipe", "Joined a team vault"));
    return reportText(r);
  },

  sync_team_vault: async (a, call) => {
    const team = await teamOf(a.vault);
    const choices = Object.fromEntries(
      (a.resolve ?? []).map((c: { item: string; keep: TeamChoice }) => [c.item, c.keep]),
    ) as Record<string, TeamChoice>;
    const { sync, statuses } = useTeams.getState();
    const names = new Map(statuses[team.id]?.report?.conflicts.map((c) => [c.item, c.label]));
    const items = Object.entries(choices).map(([item, keep]) => {
      const name = names.get(item);
      // Sem isso, a pergunta mostraria só um código.
      if (!name) throw new Error(`"${item}" is not a conflict of the last sync; sync without "resolve" first`);
      return keep === "mine"
        ? tr(`${name}: vale o que está neste computador`, `${name}: what is on this computer wins`)
        : tr(`${name}: vale o que está no cofre`, `${name}: what is in the vault wins`);
    });
    if (a.allow_deletions) {
      const gone = statuses[team.id]?.report?.askDeletions ?? [];
      if (!gone.length) throw new Error("the last sync did not ask about deletions; sync without \"allow_deletions\" first");
      items.push(tr(`Excluir: ${gone.join(", ")}`, `Delete: ${gone.join(", ")}`));
    }
    if (items.length) {
      await call.confirm(tr(`Sincronizar "${team.name}" assim?`, `Sync "${team.name}" like this?`), items, tr("Sincronizar", "Sync"));
    }
    const run = () => sync(team.id, choices, !!a.allow_deletions);
    const r = await run().catch(async (e) => {
      if (toAppError(e).kind !== "teamLocked") throw e;
      const typed = await call.ask(
        tr(`A senha de "${team.name}" mudou`, `The password of "${team.name}" changed`),
        [errorMessage(e)],
        tr("Abrir", "Open"),
        [{ key: "a", label: tr("Senha nova do cofre", "New vault password"), secret: true }],
      );
      await teamsApi.unlock(team.id, typed.a);
      return run();
    });
    if (!r.askDeletions.length) call.done(tr(`Cofre "${team.name}" sincronizado`, `Vault "${team.name}" synced`));
    return reportText(r);
  },

  change_team_vault_password: async (a, call) => {
    const team = await teamOf(a.vault);
    const password = await newPassword(
      call,
      tr(`Trocar a senha de "${team.name}"?`, `Change the password of "${team.name}"?`),
      [tr("Cada pessoa da equipe vai precisar digitar a senha nova.", "Each person of the team will have to type the new password.")],
      tr("Trocar", "Change"),
    );
    await teamsApi.changePassword(team.id, password);
    call.done(tr(`Senha do cofre "${team.name}" trocada`, `Password of the vault "${team.name}" changed`));
    return "password changed; whoever left the team still knows the passwords and keys they already received, so change those on the servers too";
  },

  leave_team_vault: async (a, call) => {
    const team = await teamOf(a.vault);
    await call.confirm(
      tr(`Sair do cofre "${team.name}"?`, `Leave the vault "${team.name}"?`),
      [tr("Os hosts continuam neste computador e no cofre, mas param de sincronizar.", "The hosts stay on this computer and in the vault, but they stop syncing.")],
      tr("Sair", "Leave"),
    );
    await teamsApi.leave(team.id);
    await load();
    call.done(tr(`Saiu do cofre "${team.name}"`, `Left the vault "${team.name}"`));
    return `left ${team.name}; its hosts stay on this computer`;
  },
};
