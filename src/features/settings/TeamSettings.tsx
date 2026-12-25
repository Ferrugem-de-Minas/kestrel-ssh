import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { errorMessage } from "../../api/errors";
import { teamsApi } from "../../api/teams";
import type { SyncReport, Team, TeamChoice, TeamConflict, TeamLocation } from "../../api/types";
import { Field, Segmented, Toggle } from "../../components/fields";
import { Icon } from "../../components/Icon";
import { formatDate, plural } from "../../lib/format";
import { tr } from "../../lib/i18n";
import { dialogs } from "../../state/dialogsStore";
import { allGroupPaths, useHosts } from "../../state/hostsStore";
import { useTeams } from "../../state/teamsStore";
import { useUi } from "../../state/uiStore";

const fail = (e: unknown) => useUi.getState().notify(errorMessage(e), "error");
const MIN = tr("Ao menos 12 caracteres", "At least 12 characters");

export function TeamSettings() {
  const { teams } = useTeams();
  const [form, setForm] = useState<"create" | "join" | null>(null);
  return (
    <>
      <p className="hint">
        {tr(
          "Compartilhe um grupo de hosts com a equipe por uma pasta em comum ou um repositório Git privado. Tudo é cifrado neste computador antes de sair, então não é preciso servidor.",
          "Share a group of hosts with your team through a common folder or a private Git repository. Everything is encrypted on this computer before it leaves, so no server is needed.",
        )}
      </p>
      {teams.map((t) => (
        <TeamCard key={t.id} team={t} />
      ))}
      {form ? (
        <TeamForm key={form} join={form === "join"} close={() => setForm(null)} />
      ) : (
        <div className="row">
          <button onClick={() => setForm("create")}>
            <Icon name="plus" size={15} />{tr(" Criar cofre…", " Create a vault…")}
          </button>
          <button onClick={() => setForm("join")}>
            <Icon name="user" size={15} />{tr(" Entrar num cofre…", " Join a vault…")}
          </button>
        </div>
      )}
    </>
  );
}

function summary(r: SyncReport): string {
  const parts = [
    r.received.length && tr(`${plural(r.received.length, "recebido", "recebidos")}`, `${r.received.length} received`),
    r.sent.length && tr(`${plural(r.sent.length, "enviado", "enviados")}`, `${r.sent.length} sent`),
    r.deletedHere.length && tr(`${plural(r.deletedHere.length, "excluído", "excluídos")} aqui`, `${r.deletedHere.length} deleted here`),
    r.deletedThere.length && tr(`${plural(r.deletedThere.length, "excluído", "excluídos")} do cofre`, `${r.deletedThere.length} deleted from the vault`),
  ].filter(Boolean);
  return parts.join(", ") || tr("nada mudou", "nothing changed");
}

function TeamCard({ team }: { team: Team }) {
  const status = useTeams((s) => s.statuses[team.id]);
  const busy = useTeams((s) => s.syncing.includes(team.id));
  const { sync, load } = useTeams.getState();
  const report = status?.report;

  const unlock = async () => {
    const r = await dialogs.askForm(
      tr("Senha nova do cofre", "New vault password"),
      [{ name: "a", label: tr("Senha", "Password"), secret: true }],
      { message: tr(`Alguém trocou a senha de "${team.name}".`, `Someone changed the password of "${team.name}".`), submitLabel: tr("Abrir", "Open") },
    );
    if (r) await teamsApi.unlock(team.id, r.a).then(() => sync(team.id)).catch(fail);
  };

  const changePassword = async () => {
    const r = await dialogs.askForm(
      tr("Trocar a senha do cofre", "Change the vault password"),
      [
        { name: "a", label: tr("Senha nova", "New password"), secret: true, placeholder: MIN },
        { name: "b", label: tr("Repita a senha", "Repeat the password"), secret: true },
      ],
      {
        message: tr(
          "O cofre é cifrado de novo com outra chave, e cada pessoa precisa digitar a senha nova. Quem saiu da equipe ainda conhece as senhas e chaves que já recebeu: troque-as também nos servidores.",
          "The vault is encrypted again with another key, and each person has to type the new password. Whoever left the team still knows the passwords and keys they already received: change those on the servers too.",
        ),
        submitLabel: tr("Trocar", "Change"),
      },
    );
    if (!r) return;
    if (r.a !== r.b) return fail(tr("As senhas não são iguais.", "The passwords don't match."));
    await teamsApi
      .changePassword(team.id, r.a)
      .then(() => useUi.getState().notify(tr("Senha do cofre trocada.", "Vault password changed.")))
      .catch(fail);
  };

  const leave = async () => {
    const ok = await dialogs.confirm(
      tr(`Sair de "${team.name}"?`, `Leave "${team.name}"?`),
      tr("Os hosts continuam neste computador e no cofre, mas param de sincronizar.", "The hosts stay on this computer and in the vault, but they stop syncing."),
      { confirmLabel: tr("Sair", "Leave") },
    );
    if (ok) await teamsApi.leave(team.id).then(load).catch(fail);
  };

  const choose = (c: TeamConflict, choice: TeamChoice) => void sync(team.id, { [c.item]: choice }).catch(fail);
  const place = team.location.type === "git" ? team.location.url : team.location.path;

  return (
    <div className="team">
      <div className="row between">
        <div className="two-lines">
          <strong>{team.name}</strong>
          <span className="field-hint">
            {tr("Grupo", "Group")} {team.group} · {place}
            {!team.secrets && tr(" · sem senhas", " · without passwords")}
          </span>
        </div>
        <div className="row">
          <button disabled={busy} onClick={() => void sync(team.id).catch(fail)}>
            <Icon name="refresh" size={15} />{busy ? tr(" Sincronizando…", " Syncing…") : tr(" Sincronizar", " Sync")}
          </button>
          <button disabled={busy} onClick={changePassword}>{tr("Trocar senha…", "Change password…")}</button>
          <button disabled={busy} onClick={leave}>{tr("Sair", "Leave")}</button>
        </div>
      </div>
      <p className="hint" role="status">
        {team.lastSync ? tr(`Sincronizado ${formatDate(team.lastSync)}`, `Synced ${formatDate(team.lastSync)}`) : tr("Ainda não sincronizado", "Not synced yet")}
        {report && !report.askDeletions.length && `: ${summary(report)}`}
      </p>
      {status?.locked ? (
        <div className="row between team-alert">
          <span>{tr("A senha deste cofre mudou.", "The password of this vault changed.")}</span>
          <button onClick={unlock}>{tr("Digitar a senha nova…", "Type the new password…")}</button>
        </div>
      ) : (
        status?.error && <p className="team-alert">{status.error}</p>
      )}
      {report?.warnings.map((w) => (
        <p key={w} className="hint">{w}</p>
      ))}
      {!!report?.askDeletions.length && (
        <div className="team-alert">
          <p>
            {tr(
              `Sincronizar excluiria ${report.askDeletions.length} itens: ${report.askDeletions.join(", ")}. Nada foi mudado ainda.`,
              `Syncing would delete ${report.askDeletions.length} items: ${report.askDeletions.join(", ")}. Nothing was changed yet.`,
            )}
          </p>
          <button className="danger" disabled={busy} onClick={() => void sync(team.id, {}, true).catch(fail)}>
            {tr("Excluir e sincronizar", "Delete and sync")}
          </button>
        </div>
      )}
      {report?.conflicts.map((c) => (
        <div key={c.item} className="row between team-alert">
          <span>
            <strong>{c.label}</strong>{" "}
            {c.deletedHere
              ? tr("foi tirado daqui e mudou no cofre", "was removed here and changed in the vault")
              : c.deletedThere
                ? tr("mudou aqui e foi excluído do cofre", "changed here and was deleted from the vault")
                : tr("mudou aqui e no cofre", "changed here and in the vault")}
          </span>
          <div className="row">
            <button disabled={busy} onClick={() => choose(c, "mine")}>
              {c.deletedHere ? tr("Excluir do cofre", "Delete from the vault") : tr("Manter o meu", "Keep mine")}
            </button>
            <button disabled={busy} onClick={() => choose(c, "theirs")}>
              {c.deletedThere ? tr("Excluir aqui", "Delete here") : tr("Usar o do cofre", "Use the vault's")}
            </button>
          </div>
        </div>
      ))}
    </div>
  );
}

function TeamForm({ join, close }: { join: boolean; close: () => void }) {
  const { hosts, groups } = useHosts();
  const [kind, setKind] = useState<TeamLocation["type"]>("git");
  const [place, setPlace] = useState("");
  const [name, setName] = useState("");
  const [group, setGroup] = useState("");
  const [secrets, setSecrets] = useState(true);
  const [password, setPassword] = useState("");
  const [again, setAgain] = useState("");
  const [busy, setBusy] = useState(false);

  const pick = async () => {
    const path = await open({ directory: true, multiple: false, title: tr("Pasta compartilhada", "Shared folder") });
    if (typeof path === "string") setPlace(path);
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!join && password !== again) return fail(tr("As senhas não são iguais.", "The passwords don't match."));
    const location: TeamLocation = kind === "git" ? { type: "git", url: place } : { type: "folder", path: place };
    setBusy(true);
    try {
      const report = join
        ? await teamsApi.join(location, password, group.trim() || null)
        : await teamsApi.create({ name, location, group, secrets }, password);
      await useTeams.getState().joined(report);
      close();
    } catch (err) {
      fail(err);
      // O cofre pode ter sido criado e só a primeira sincronização ter falhado.
      await useTeams.getState().load().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="stack team" onSubmit={submit}>
      <Segmented
        label={tr("Onde fica", "Where it is")}
        value={kind}
        onChange={(v) => {
          setKind(v);
          setPlace("");
        }}
        options={[
          { value: "git", label: tr("Repositório Git", "Git repository") },
          { value: "folder", label: tr("Pasta", "Folder") },
        ]}
      />
      {kind === "git" ? (
        <Field
          label={tr("Endereço do repositório", "Repository address")}
          hint={tr("Use um repositório privado. O Kestrel usa o login do Git deste computador.", "Use a private repository. Kestrel uses the Git login of this computer.")}
        >
          <input required value={place} onChange={(e) => setPlace(e.target.value)} placeholder="git@github.com:empresa/cofre.git" spellCheck={false} />
        </Field>
      ) : (
        <div className="row team-place">
          <Field label={tr("Pasta compartilhada", "Shared folder")} hint={tr("Uma pasta de rede ou sincronizada, como Syncthing, Dropbox ou Nextcloud.", "A network or synced folder, such as Syncthing, Dropbox or Nextcloud.")}>
            <input required value={place} onChange={(e) => setPlace(e.target.value)} spellCheck={false} />
          </Field>
          <button type="button" onClick={pick}>{tr("Escolher…", "Choose…")}</button>
        </div>
      )}
      {!join && (
        <Field label={tr("Nome do cofre", "Vault name")}>
          <input required value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
      )}
      <Field
        label={join ? tr("Grupo daqui (opcional)", "Group here (optional)") : tr("Grupo a compartilhar", "Group to share")}
        hint={
          join
            ? tr("Onde os hosts da equipe aparecem. Em branco, usa o nome do cofre.", "Where the team's hosts appear. If blank, the name of the vault is used.")
            : tr("Todos os hosts deste grupo e dos subgrupos vão para a equipe, inclusive os que você criar depois.", "All hosts of this group and its subgroups go to the team, including the ones you create later.")
        }
      >
        <input required={!join} list="team-groups" value={group} onChange={(e) => setGroup(e.target.value)} />
      </Field>
      <datalist id="team-groups">
        {allGroupPaths(hosts, groups).map((g) => (
          <option key={g} value={g} />
        ))}
      </datalist>
      {!join && (
        <Toggle
          label={tr("Compartilhar também senhas e chaves privadas", "Share passwords and private keys too")}
          hint={tr("Desligado, cada pessoa usa o próprio login.", "When off, each person uses their own login.")}
          checked={secrets}
          onChange={setSecrets}
        />
      )}
      <Field
        label={tr("Senha do cofre", "Vault password")}
        hint={join ? undefined : tr("Entregue à equipe por outro caminho. Sem ela não há como abrir o cofre.", "Give it to the team some other way. Without it, the vault can't be opened.")}
      >
        <input required type="password" autoComplete="off" value={password} placeholder={join ? undefined : MIN} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      {!join && (
        <Field label={tr("Repita a senha", "Repeat the password")}>
          <input required type="password" autoComplete="off" value={again} onChange={(e) => setAgain(e.target.value)} />
        </Field>
      )}
      <div className="row end">
        <button type="button" disabled={busy} onClick={close}>{tr("Cancelar", "Cancel")}</button>
        <button className="primary" disabled={busy}>
          {busy ? tr("Aguarde…", "Please wait…") : join ? tr("Entrar", "Join") : tr("Criar cofre", "Create vault")}
        </button>
      </div>
    </form>
  );
}
