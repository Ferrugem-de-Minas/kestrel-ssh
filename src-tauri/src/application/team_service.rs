use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, Mutex},
};

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::ports::{
    secret_key, Pushed, Repository, SecretStore, TeamFiles, TeamStore, VaultCipher,
};
use crate::domain::{
    host::{in_group, normalize_group, AuthMethod, Group, Host, HostDraft, HostId},
    keychain::{Identity, KeyEntry},
    snippet::Snippet,
    team::{decide, Remote, Step, Team, TeamLocation, DELETED},
    AppError, AppResult, Entity,
};

const VERSION: u32 = 1;
/// O arquivo pode parar num repositório: quem tenta adivinhar tem todo o tempo do mundo.
const MIN_PASSWORD: usize = 12;
const VAULT: &str = "vault.json";
const RETRIES: usize = 4;
/// Até aqui, uma leva de exclusões não pede confirmação.
const FEW: usize = 5;

type Key = [u8; 32];

/// `vault.json`: a chave do cofre, cifrada com a senha.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultFile {
    key_id: String,
    sealed: String,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct VaultInfo {
    version: u32,
    id: String,
    name: String,
    secrets: bool,
    /// A atual primeiro. As antigas ainda abrem o que alguém gravou antes de saber da troca.
    keys: Vec<String>,
}

/// O que vai cifrado em cada arquivo.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
#[allow(clippy::large_enum_variant)] // Poucos de cada vez, e nunca guardados.
enum Item {
    Deleted {
        label: String,
    },
    Host {
        host: Host,
        secret: Option<String>,
        proxy_secret: Option<String>,
    },
    Group {
        group: Group,
    },
    Key {
        key: KeyEntry,
        pem: String,
        passphrase: Option<String>,
    },
    Identity {
        identity: Identity,
        password: Option<String>,
    },
    Snippet {
        snippet: Snippet,
    },
}

impl Item {
    fn label(&self) -> String {
        match self {
            Item::Deleted { label } => label.clone(),
            Item::Host { host, .. } => host.label.clone(),
            Item::Group { group } => group.path.clone(),
            Item::Key { key, .. } => key.label.clone(),
            Item::Identity { identity, .. } => identity.label.clone(),
            Item::Snippet { snippet } => snippet.name.clone(),
        }
    }
}

/// A escolha de quem sincroniza para um item que mudou nos dois lados.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Choice {
    Mine,
    Theirs,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conflict {
    pub item: String,
    pub label: String,
    /// `host`, `group`, `key`, `identity` ou `snippet`.
    pub kind: &'static str,
    pub deleted_here: bool,
    pub deleted_there: bool,
}

#[derive(Debug, Default, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReport {
    pub sent: Vec<String>,
    pub received: Vec<String>,
    pub deleted_here: Vec<String>,
    pub deleted_there: Vec<String>,
    pub conflicts: Vec<Conflict>,
    pub warnings: Vec<String>,
    /// Exclusões demais para fazer sem perguntar. Com algo aqui, nada foi mudado.
    pub ask_deletions: Vec<String>,
}

/// O que a interface mostra de cada cofre.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TeamView {
    pub id: String,
    pub name: String,
    pub location: TeamLocation,
    pub group: String,
    pub secrets: bool,
    pub last_sync: Option<i64>,
}

impl From<Team> for TeamView {
    fn from(t: Team) -> Self {
        Self {
            id: t.id,
            name: t.name,
            location: t.location,
            group: t.group,
            secrets: t.secrets,
            last_sync: t.last_sync,
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NewTeam {
    pub name: String,
    pub location: TeamLocation,
    pub group: String,
    pub secrets: bool,
}

pub struct TeamRepositories {
    pub teams: Arc<dyn Repository<Team>>,
    pub hosts: Arc<dyn Repository<Host>>,
    pub groups: Arc<dyn Repository<Group>>,
    pub keys: Arc<dyn Repository<KeyEntry>>,
    pub identities: Arc<dyn Repository<Identity>>,
    pub snippets: Arc<dyn Repository<Snippet>>,
}

/// Sincroniza grupos de hosts com cofres cifrados, sem servidor.
pub struct TeamService {
    repos: TeamRepositories,
    secrets: Arc<dyn SecretStore>,
    cipher: Arc<dyn VaultCipher>,
    store: Arc<dyn TeamStore>,
    /// Uma sincronização de cada vez.
    busy: Mutex<()>,
}

/// O que chegou do cofre nesta leitura.
struct There {
    files: TeamFiles,
    items: BTreeMap<String, Item>,
    /// Arquivos que nenhuma chave abriu: ficam como estão.
    unreadable: BTreeSet<String>,
}

/// O que ainda precisa ser gravado no cofre.
#[derive(Default)]
struct Outbox {
    files: TeamFiles,
    bases: BTreeMap<String, String>,
}

impl TeamService {
    pub fn new(
        repos: TeamRepositories,
        secrets: Arc<dyn SecretStore>,
        cipher: Arc<dyn VaultCipher>,
        store: Arc<dyn TeamStore>,
    ) -> Self {
        Self {
            repos,
            secrets,
            cipher,
            store,
            busy: Mutex::new(()),
        }
    }

    pub fn list(&self) -> AppResult<Vec<TeamView>> {
        let mut list: Vec<TeamView> = self
            .repos
            .teams
            .list()?
            .into_iter()
            .map(TeamView::from)
            .collect();
        list.sort_by_key(|t| t.name.to_lowercase());
        Ok(list)
    }

    // ---- entrar e sair ----

    pub fn create(&self, new: NewTeam, password: &str) -> AppResult<SyncReport> {
        let guard = self.busy.lock().unwrap();
        check_password(password)?;
        let name = new.name.trim().to_string();
        if name.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "Dê um nome ao cofre",
                "Give the vault a name",
            )));
        }
        let group = self.free_group(&new.group, None)?;
        let key = self.cipher.new_key();
        let team = Team {
            id: Uuid::new_v4().to_string(),
            name,
            location: checked(new.location)?,
            group,
            secrets: new.secrets,
            key_id: self.key_id(&key),
            last_sync: None,
            bases: BTreeMap::new(),
        };
        let done = (|| {
            let seen = self.store.pull(&team.id, &team.location)?;
            if !seen.is_empty() {
                return Err(AppError::validation(crate::i18n::tr(
                    "Já existe um cofre neste lugar. Use \"Entrar num cofre\".",
                    "There is already a vault in this place. Use \"Join a vault\".",
                )));
            }
            let files =
                TeamFiles::from([(VAULT.into(), self.vault_file(&team, &[key], password)?)]);
            match self.store.push(&team.id, &team.location, &seen, &files)? {
                Pushed::Done => self.adopt(&team, &[key]),
                Pushed::Raced => Err(raced()),
            }
        })();
        if let Err(e) = done {
            let _ = self.store.forget(&team.id);
            return Err(e);
        }
        drop(guard);
        self.sync(&team.id, &BTreeMap::new(), false)
    }

    /// Entra num cofre que alguém criou. `group` vazio usa o nome do cofre.
    pub fn join(
        &self,
        location: TeamLocation,
        password: &str,
        group: Option<String>,
    ) -> AppResult<SyncReport> {
        let guard = self.busy.lock().unwrap();
        let location = checked(location)?;
        // O id só aparece depois de abrir.
        let temporary = Uuid::new_v4().to_string();
        let files = self.store.pull(&temporary, &location);
        let _ = self.store.forget(&temporary);
        let files = files?;
        let (info, keys) = self.open_vault(&files, password)?;
        if self.repos.teams.get(&info.id)?.is_some() {
            return Err(AppError::validation(crate::i18n::tr(
                "Este computador já participa deste cofre",
                "This computer is already in this vault",
            )));
        }
        let wanted = group.filter(|g| !g.trim().is_empty());
        let team = Team {
            group: self.free_group(wanted.as_deref().unwrap_or(&info.name), Some(&files))?,
            id: info.id,
            name: info.name,
            location,
            secrets: info.secrets,
            key_id: self.key_id(&keys[0]),
            last_sync: None,
            bases: BTreeMap::new(),
        };
        self.adopt(&team, &keys)?;
        drop(guard);
        self.sync(&team.id, &BTreeMap::new(), false)
    }

    /// Para de sincronizar. Os hosts continuam neste computador e no cofre.
    pub fn leave(&self, id: &str) -> AppResult<()> {
        let _guard = self.busy.lock().unwrap();
        self.team(id)?;
        self.repos.teams.delete(id)?;
        self.secrets.delete(&secret_key::team(id))?;
        self.store.forget(id)
    }

    /// Guarda a chave nova depois que alguém trocou a senha do cofre.
    pub fn unlock(&self, id: &str, password: &str) -> AppResult<()> {
        let _guard = self.busy.lock().unwrap();
        let mut team = self.team(id)?;
        let files = self.store.pull(id, &team.location)?;
        let (info, keys) = self.open_vault(&files, password)?;
        if info.id != team.id {
            return Err(other_vault());
        }
        team.key_id = self.key_id(&keys[0]);
        self.remember_keys(id, &keys)?;
        self.repos.teams.upsert(team)
    }

    /// Troca a senha e a chave, e cifra tudo de novo: quem saiu da equipe
    /// não abre o que for gravado daqui em diante.
    pub fn change_password(&self, id: &str, password: &str) -> AppResult<()> {
        check_password(password)?;
        let _guard = self.busy.lock().unwrap();
        for _ in 0..RETRIES {
            let mut team = self.team(id)?;
            let mut keys = self.keys(&team)?;
            let there = self.read(&team, &keys)?;
            if !there.unreadable.is_empty() {
                return Err(AppError::validation(crate::i18n::tr(
                    "Alguns arquivos do cofre não abrem com a chave daqui. Sincronize antes de trocar a senha.",
                    "Some files of the vault don't open with the key here. Sync before changing the password.",
                )));
            }
            let key = self.cipher.new_key();
            keys.insert(0, key);
            let mut files = TeamFiles::new();
            for (item, content) in &there.items {
                files.insert(file_of(item), self.seal(&key, item, content)?);
            }
            team.key_id = self.key_id(&key);
            files.insert(VAULT.into(), self.vault_file(&team, &keys, password)?);
            // A chave primeiro: gravar o cofre e perdê-la trancaria este computador.
            let before = self.secrets.get(&secret_key::team(id))?;
            self.remember_keys(id, &keys)?;
            match self.store.push(id, &team.location, &there.files, &files) {
                Ok(Pushed::Done) => return self.repos.teams.upsert(team),
                other => {
                    if let Some(b) = before {
                        self.secrets.set(&secret_key::team(id), &b)?;
                    }
                    other?;
                }
            }
        }
        Err(raced())
    }

    // ---- grupos que mudam de lugar ----

    /// Renomeia ou apaga (`to` vazio ou o grupo de cima) sem uma sincronização no meio:
    /// ela veria os hosts fora do cofre e os excluiria para a equipe toda.
    pub fn moving_group<T>(
        &self,
        from: &str,
        to: Option<&str>,
        change: impl FnOnce() -> AppResult<T>,
    ) -> AppResult<T> {
        let _guard = self.busy.lock().unwrap();
        let to = to.and_then(normalize_group);
        if to.as_deref() == Some(from) {
            return change();
        }
        let (inside, others): (Vec<Team>, Vec<Team>) = self
            .repos
            .teams
            .list()?
            .into_iter()
            .partition(|t| in_group(&t.group, from));
        let mut moved = Vec::new();
        for mut t in inside {
            let path = rebased(&t.group, from, to.as_deref());
            if others.iter().any(|o| overlap(&o.group, &path)) {
                return Err(nested());
            }
            let taken = |g: &str| in_group(g, &path) && !in_group(g, from);
            if let Some(h) = self
                .repos
                .hosts
                .list()?
                .iter()
                .find(|h| h.group.as_deref().is_some_and(taken))
            {
                return Err(has_hosts(&path, &h.label));
            }
            t.group = path;
            moved.push(t);
        }
        let done = change()?;
        for t in moved {
            self.repos.teams.upsert(t)?;
        }
        Ok(done)
    }

    pub fn check_group_delete(&self, path: &str) -> AppResult<()> {
        match self.repos.teams.list()?.iter().find(|t| t.group == path) {
            Some(t) => Err(AppError::validation(crate::trf!(
                "Este grupo é o do cofre de equipe \"{}\". Saia do cofre antes de apagá-lo.",
                "This group belongs to the team vault \"{}\". Leave the vault before deleting it.",
                t.name
            ))),
            None => Ok(()),
        }
    }

    // ---- sincronizar ----

    pub fn sync(
        &self,
        id: &str,
        choices: &BTreeMap<String, Choice>,
        allow_deletions: bool,
    ) -> AppResult<SyncReport> {
        let _guard = self.busy.lock().unwrap();
        let mut report = SyncReport::default();
        for _ in 0..RETRIES {
            let mut team = self.team(id)?;
            let keys = self.keys(&team)?;
            let there = self.read(&team, &keys)?;
            let mut out = Outbox::default();
            // O que já entrou numa volta anterior não se repete; o resto é refeito.
            report.sent.clear();
            report.deleted_there.clear();
            report.conflicts.clear();
            report.warnings.clear();

            let main = self.hosts_and_groups(&team, &keys)?;
            let mut plan = Vec::new();
            for item in ids(&main.items, &there, &team, &["g-", "h-"]) {
                let here = main.items.get(&item);
                let step = self.step(
                    &team,
                    &keys,
                    &item,
                    here,
                    &there,
                    main.elsewhere.contains(&item),
                )?;
                plan.push((item, step));
            }
            let gone: Vec<String> = plan
                .iter()
                .filter(|(_, s)| matches!(s, Step::SendDeletion | Step::DeleteHere))
                .filter_map(|(i, _)| there.items.get(i).or(main.items.get(i)).map(Item::label))
                .collect();
            if !allow_deletions && gone.len() > FEW && gone.len() * 2 > team.bases.len() {
                report.ask_deletions = gone;
                return Ok(report);
            }
            for (item, step) in plan {
                self.apply(
                    &mut team,
                    &keys,
                    &item,
                    step,
                    &main.items,
                    &there,
                    choices,
                    &mut out,
                    &mut report,
                )?;
            }
            // Só agora se sabe de que chaves e identidades os hosts precisam.
            self.dependencies(&mut team, &keys, &there, choices, &mut out, &mut report)?;

            if !there.unreadable.is_empty() {
                report.warnings.push(crate::trf!(
                    "{} arquivo(s) do cofre não abriram e ficaram como estão",
                    "{} file(s) of the vault didn't open and stay as they are",
                    there.unreadable.len()
                ));
            }
            // O que chegou já está gravado aqui; o que vai só conta depois de ir.
            self.repos.teams.upsert(team.clone())?;
            if !out.files.is_empty()
                && self
                    .store
                    .push(id, &team.location, &there.files, &out.files)?
                    == Pushed::Raced
            {
                continue;
            }
            team.bases.extend(out.bases);
            team.last_sync = Some(chrono::Utc::now().timestamp());
            self.repos.teams.upsert(team)?;
            return Ok(report);
        }
        Err(raced())
    }

    fn step(
        &self,
        team: &Team,
        keys: &[Key],
        id: &str,
        here: Option<&Item>,
        there: &There,
        elsewhere: bool,
    ) -> AppResult<Step> {
        if there.unreadable.contains(id) {
            return Ok(Step::Nothing);
        }
        let mine = here.map(|i| self.digest(keys, i)).transpose()?;
        let theirs = match there.items.get(id) {
            None => None,
            Some(Item::Deleted { .. }) => Some(None),
            Some(i) => Some(Some(self.digest(keys, i)?)),
        };
        let remote = match &theirs {
            None => Remote::Absent,
            Some(None) => Remote::Deleted,
            Some(Some(d)) => Remote::Some(d),
        };
        let base = team.bases.get(id).map(String::as_str);
        Ok(decide(base, mine.as_deref(), remote, elsewhere))
    }

    #[allow(clippy::too_many_arguments)]
    fn apply(
        &self,
        team: &mut Team,
        keys: &[Key],
        id: &str,
        step: Step,
        here: &BTreeMap<String, Item>,
        there: &There,
        choices: &BTreeMap<String, Choice>,
        out: &mut Outbox,
        report: &mut SyncReport,
    ) -> AppResult<()> {
        let (mine, theirs) = (here.get(id), there.items.get(id));
        let deleted_there = matches!(theirs, Some(Item::Deleted { .. }));
        let step = match (step, choices.get(id)) {
            (Step::Conflict, Some(Choice::Mine)) if mine.is_some() => Step::Send,
            (Step::Conflict, Some(Choice::Mine)) => Step::SendDeletion,
            (Step::Conflict, Some(Choice::Theirs)) if deleted_there => Step::DeleteHere,
            (Step::Conflict, Some(Choice::Theirs)) => Step::Receive,
            (s, _) => s,
        };
        let label = mine.or(theirs).map(Item::label).unwrap_or_default();
        match step {
            Step::Nothing => {}
            Step::Adopt => {
                let base = match theirs {
                    Some(i) if !deleted_there => self.digest(keys, i)?,
                    _ => DELETED.into(),
                };
                team.bases.insert(id.into(), base);
            }
            Step::Send => {
                let item = mine.expect("há o que enviar");
                out.files
                    .insert(file_of(id), self.seal(&keys[0], id, item)?);
                out.bases.insert(id.into(), self.digest(keys, item)?);
                report.sent.push(label);
            }
            Step::SendDeletion => {
                let gone = Item::Deleted {
                    label: label.clone(),
                };
                out.files
                    .insert(file_of(id), self.seal(&keys[0], id, &gone)?);
                out.bases.insert(id.into(), DELETED.into());
                report.deleted_there.push(label);
            }
            Step::Receive => {
                let item = theirs.expect("há o que receber");
                self.receive(team, item)?;
                team.bases.insert(id.into(), self.digest(keys, item)?);
                report.received.push(item.label());
            }
            Step::DeleteHere => {
                if let Some(item) = mine {
                    self.delete_here(team, item)?;
                }
                team.bases.insert(id.into(), DELETED.into());
                report.deleted_here.push(label);
            }
            Step::Conflict => report.conflicts.push(Conflict {
                item: id.into(),
                label,
                kind: kind_of(id),
                deleted_here: mine.is_none(),
                deleted_there,
            }),
        }
        Ok(())
    }

    /// Chaves, identidades e snippets de que os hosts do cofre precisam.
    fn dependencies(
        &self,
        team: &mut Team,
        keys: &[Key],
        there: &There,
        choices: &BTreeMap<String, Choice>,
        out: &mut Outbox,
        report: &mut SyncReport,
    ) -> AppResult<()> {
        let needed = self.needed(team, report)?;
        let pending = !report.conflicts.is_empty() || !there.unreadable.is_empty();
        for id in ids(&needed, there, team, &["k-", "i-", "s-"]) {
            let used = needed.contains_key(&id);
            let copy = if used { None } else { self.dependency(&id)? };
            let same_copy = |d: &str| -> AppResult<bool> {
                Ok(match &copy {
                    Some(c) => self.digest(keys, c)? == d,
                    None => false,
                })
            };
            let step = self.step(team, keys, &id, needed.get(&id), there, copy.is_some())?;
            let step = match (step, there.items.get(&id)) {
                // Alguém tirou, mas um host daqui ainda usa.
                (Step::DeleteHere, _) => Step::Send,
                // Com algo por decidir, talvez alguém ainda precise dela.
                (Step::SendDeletion, _) if pending => Step::Nothing,
                (Step::Conflict, Some(i)) if same_copy(&self.digest(keys, i)?)? => Step::Nothing,
                // Veio do cofre, ninguém mudou e nada mais usa: sai junto.
                (Step::Adopt, Some(Item::Deleted { .. }))
                    if match team.bases.get(&id).cloned() {
                        Some(b) => same_copy(&b)? && !self.used_anywhere(&id)?,
                        None => false,
                    } =>
                {
                    if let Some(c) = &copy {
                        self.delete_here(team, c)?;
                        report.deleted_here.push(c.label());
                    }
                    Step::Adopt
                }
                (s, _) => s,
            };
            self.apply(team, keys, &id, step, &needed, there, choices, out, report)?;
        }
        Ok(())
    }

    // ---- o que há aqui ----

    fn hosts_and_groups(&self, team: &Team, keys: &[Key]) -> AppResult<Here> {
        let mut here = Here::default();
        for mut g in self.repos.groups.list()? {
            if in_group(&g.path, &team.group) {
                g.path = relative(&g.path, &team.group);
                if !team.secrets {
                    g.auth = None;
                }
                here.items
                    .insert(self.group_id(keys, &g.path), Item::Group { group: g });
            }
        }
        for mut h in self.repos.hosts.list()? {
            let id = format!("h-{}", h.id.0);
            let Some(path) = h.group.clone().filter(|p| in_group(p, &team.group)) else {
                here.elsewhere.insert(id);
                continue;
            };
            let (mut secret, mut proxy_secret) = (None, None);
            if team.secrets {
                if h.has_saved_secret {
                    secret = Some(self.secret(&secret_key::host(&h.id.0), &h.label)?);
                }
                if h.options.proxy.is_some() {
                    proxy_secret = self.secrets.get(&secret_key::proxy(&h.id.0))?;
                }
            } else {
                h.auth = AuthMethod::Password;
            }
            h.has_saved_secret = secret.is_some();
            h.group = Some(relative(&path, &team.group));
            // Só de cada pessoa.
            h.options.favorite = false;
            h.last_connected_at = None;
            h.os = None;
            h.updated_at = 0;
            here.items.insert(
                id,
                Item::Host {
                    host: h,
                    secret,
                    proxy_secret,
                },
            );
        }
        Ok(here)
    }

    fn needed(&self, team: &Team, report: &mut SyncReport) -> AppResult<BTreeMap<String, Item>> {
        let hosts = self.repos.hosts.list()?;
        let inside = |path: Option<&str>| path.is_some_and(|p| in_group(p, &team.group));
        let shared: Vec<&Host> = hosts
            .iter()
            .filter(|h| inside(h.group.as_deref()))
            .collect();
        let (groups, outside): (Vec<Group>, Vec<Group>) = self
            .repos
            .groups
            .list()?
            .into_iter()
            .partition(|g| inside(Some(&g.path)));
        // O que os hosts herdam de um grupo acima do compartilhado não vai junto.
        if let Some(g) = outside
            .iter()
            .find(|g| in_group(&team.group, &g.path) && **g != plain_group(&g.path))
        {
            report.warnings.push(crate::trf!(
                "Os valores do grupo \"{}\" não vão para o cofre: ele fica acima do grupo compartilhado",
                "The values of the group \"{}\" don't go to the vault: it is above the shared group",
                g.path
            ));
        }

        let mut ids = BTreeSet::new();
        let auths = shared
            .iter()
            .map(|h| &h.auth)
            .chain(groups.iter().filter_map(|g| g.auth.as_ref()));
        for auth in auths.filter(|_| team.secrets) {
            match auth {
                AuthMethod::StoredKey { key_id } => ids.insert(format!("k-{key_id}")),
                AuthMethod::Identity { identity_id } => ids.insert(format!("i-{identity_id}")),
                _ => false,
            };
        }
        let snippets = shared
            .iter()
            .filter_map(|h| h.options.startup_snippet_id.as_ref())
            .chain(groups.iter().filter_map(|g| g.startup_snippet_id.as_ref()));
        ids.extend(snippets.map(|s| format!("s-{s}")));

        let mut items = BTreeMap::new();
        for id in ids {
            // Um host pode apontar para algo que já foi apagado.
            let Some(item) = self.dependency(&id)? else {
                continue;
            };
            if let Item::Identity { identity, .. } = &item {
                if let Some(k) = &identity.key_id {
                    let key = format!("k-{k}");
                    if let Some(i) = self.dependency(&key)? {
                        items.insert(key, i);
                    }
                }
            }
            items.insert(id, item);
        }

        let jumps = shared
            .iter()
            .map(|h| (&h.label, &h.options.jump_host_ids))
            .chain(groups.iter().map(|g| (&g.path, &g.jump_host_ids)));
        for (label, jump) in jumps.flat_map(|(l, js)| js.iter().map(move |j| (l, j))) {
            if !shared.iter().any(|h| h.id == *jump) {
                let name = hosts.iter().find(|h| h.id == *jump);
                let name = name.map_or("?", |h| h.label.as_str());
                report.warnings.push(crate::trf!(
                    "\"{label}\" passa por \"{name}\", que não está no cofre",
                    "\"{label}\" goes through \"{name}\", which is not in the vault"
                ));
            }
        }
        Ok(items)
    }

    /// Uma chave, identidade ou snippet como iria para o cofre.
    fn dependency(&self, id: &str) -> AppResult<Option<Item>> {
        let (kind, raw) = id.split_at(2);
        Ok(match kind {
            "k-" => match self.repos.keys.get(raw)? {
                Some(key) => Some(Item::Key {
                    pem: self.secret(&secret_key::private_key(raw), &key.label)?,
                    passphrase: self.secrets.get(&secret_key::passphrase(raw))?,
                    key,
                }),
                None => None,
            },
            "i-" => match self.repos.identities.get(raw)? {
                Some(identity) => Some(Item::Identity {
                    password: match identity.has_password {
                        true => Some(self.secret(&secret_key::identity(raw), &identity.label)?),
                        false => None,
                    },
                    identity,
                }),
                None => None,
            },
            _ => self.repos.snippets.get(raw)?.map(|mut snippet| {
                // Os alvos são de quem criou, e podem estar fora do cofre.
                snippet.host_ids.clear();
                Item::Snippet { snippet }
            }),
        })
    }

    /// Um segredo que deveria existir. Sem ele, "sem senha" iria para a equipe toda.
    fn secret(&self, name: &str, label: &str) -> AppResult<String> {
        self.secrets.get(name)?.ok_or_else(|| {
            AppError::validation(crate::trf!(
                "O segredo de \"{label}\" não está no cofre deste computador. Digite-o de novo antes de sincronizar.",
                "The secret of \"{label}\" is not in the vault of this computer. Type it again before syncing."
            ))
        })
    }

    fn used_anywhere(&self, id: &str) -> AppResult<bool> {
        let (hosts, groups) = (self.repos.hosts.list()?, self.repos.groups.list()?);
        let raw = &id[2..];
        let by_auth = |a: &AuthMethod| match a {
            AuthMethod::StoredKey { key_id } => id.starts_with("k-") && key_id == raw,
            AuthMethod::Identity { identity_id } => id.starts_with("i-") && identity_id == raw,
            _ => false,
        };
        let identities = self.repos.identities.list()?;
        Ok(hosts.iter().any(|h| by_auth(&h.auth))
            || groups.iter().any(|g| g.auth.as_ref().is_some_and(by_auth))
            || (id.starts_with("k-")
                && identities.iter().any(|i| i.key_id.as_deref() == Some(raw)))
            || (id.starts_with("s-")
                && (hosts
                    .iter()
                    .any(|h| h.options.startup_snippet_id.as_deref() == Some(raw))
                    || groups
                        .iter()
                        .any(|g| g.startup_snippet_id.as_deref() == Some(raw)))))
    }

    // ---- gravar aqui ----

    fn receive(&self, team: &Team, item: &Item) -> AppResult<()> {
        let r = &self.repos;
        // Segredos antes, para nada apontar para o vazio.
        match item.clone() {
            Item::Host {
                host,
                secret,
                proxy_secret,
            } => {
                let old = r.hosts.get(&host.id.0)?;
                let mut host = checked_host(host)?;
                host.group = Some(absolute(host.group.as_deref().unwrap_or(""), &team.group));
                host.updated_at = chrono::Utc::now().timestamp();
                if let Some(o) = &old {
                    host.options.favorite = o.options.favorite;
                    host.last_connected_at = o.last_connected_at;
                    host.os = o.os.clone();
                }
                let id = host.id.0.clone();
                if team.secrets {
                    let had = old.as_ref().is_some_and(|o| o.has_saved_secret);
                    host.has_saved_secret = secret.is_some();
                    self.replace(&secret_key::host(&id), secret, had)?;
                    let had = old.as_ref().is_some_and(|o| o.options.proxy.is_some());
                    self.replace(&secret_key::proxy(&id), proxy_secret, had)?;
                } else {
                    // Cada pessoa entra com o login dela.
                    host.has_saved_secret = old.as_ref().is_some_and(|o| o.has_saved_secret);
                    host.auth = old.map_or(AuthMethod::Password, |o| o.auth);
                }
                r.hosts.upsert(host)
            }
            Item::Group { mut group } => {
                group.path = absolute(&group.path, &team.group);
                if !team.secrets {
                    group.auth = r.groups.get(&group.path)?.and_then(|g| g.auth);
                }
                r.groups.upsert(group)
            }
            Item::Key {
                key,
                pem,
                passphrase,
            } => {
                self.secrets.set(&secret_key::private_key(&key.id), &pem)?;
                let had = r.keys.get(&key.id)?.is_some();
                self.replace(&secret_key::passphrase(&key.id), passphrase, had)?;
                r.keys.upsert(key)
            }
            Item::Identity {
                mut identity,
                password,
            } => {
                let had = r.identities.get(&identity.id)?;
                identity.has_password = password.is_some();
                self.replace(
                    &secret_key::identity(&identity.id),
                    password,
                    had.is_some_and(|i| i.has_password),
                )?;
                r.identities.upsert(identity)
            }
            Item::Snippet { mut snippet } => {
                if let Some(old) = r.snippets.get(&snippet.id)? {
                    snippet.host_ids = old.host_ids;
                }
                r.snippets.upsert(snippet)
            }
            Item::Deleted { .. } => Ok(()),
        }
    }

    fn replace(&self, name: &str, value: Option<String>, had: bool) -> AppResult<()> {
        match value {
            Some(v) => self.secrets.set(name, &v),
            None if had => self.secrets.delete(name),
            None => Ok(()),
        }
    }

    fn delete_here(&self, team: &Team, item: &Item) -> AppResult<()> {
        let r = &self.repos;
        match item {
            Item::Host { host, .. } => {
                let id = &host.id.0;
                if r.hosts.get(id)?.is_some_and(|h| h.has_saved_secret) {
                    self.secrets.delete(&secret_key::host(id))?;
                }
                if host.options.proxy.is_some() {
                    self.secrets.delete(&secret_key::proxy(id))?;
                }
                r.hosts.delete(id)
            }
            // O grupo do cofre continua, mesmo vazio.
            Item::Group { group } if group.path.is_empty() => Ok(()),
            Item::Group { group } => r.groups.delete(&absolute(&group.path, &team.group)),
            Item::Key { key, .. } => {
                self.secrets.delete(&secret_key::private_key(&key.id))?;
                self.secrets.delete(&secret_key::passphrase(&key.id))?;
                r.keys.delete(&key.id)
            }
            Item::Identity { identity, .. } => {
                if identity.has_password {
                    self.secrets.delete(&secret_key::identity(&identity.id))?;
                }
                r.identities.delete(&identity.id)
            }
            Item::Snippet { snippet } => r.snippets.delete(&snippet.id),
            Item::Deleted { .. } => Ok(()),
        }
    }

    // ---- chaves e arquivos ----

    fn team(&self, id: &str) -> AppResult<Team> {
        self.repos.teams.get(id)?.ok_or_else(|| {
            AppError::not_found(crate::i18n::tr("o cofre de equipe", "the team vault"))
        })
    }

    fn adopt(&self, team: &Team, keys: &[Key]) -> AppResult<()> {
        self.remember_keys(&team.id, keys)?;
        if self.repos.groups.get(&team.group)?.is_none() {
            self.repos.groups.upsert(plain_group(&team.group))?;
        }
        self.repos.teams.upsert(team.clone())
    }

    fn remember_keys(&self, id: &str, keys: &[Key]) -> AppResult<()> {
        let text: Vec<String> = keys.iter().map(|k| B64.encode(k)).collect();
        self.secrets.set(&secret_key::team(id), &text.join(","))
    }

    fn keys(&self, team: &Team) -> AppResult<Vec<Key>> {
        let text = self.secrets.get(&secret_key::team(&team.id))?;
        let keys = decode_keys(text.unwrap_or_default().split(','));
        keys.ok_or_else(|| locked(team))
    }

    fn key_id(&self, key: &Key) -> String {
        self.cipher.digest(key, b"id")[..16].to_string()
    }

    /// Comparar com a primeira chave deixa as bases valerem depois de trocar a senha.
    fn digest(&self, keys: &[Key], item: &Item) -> AppResult<String> {
        let plain = serde_json::to_vec(item).map_err(AppError::storage)?;
        Ok(self
            .cipher
            .digest(keys.last().expect("ao menos uma chave"), &plain))
    }

    fn group_id(&self, keys: &[Key], path: &str) -> String {
        let key = keys.last().expect("ao menos uma chave");
        let digest = self.cipher.digest(key, format!("group:{path}").as_bytes());
        format!("g-{}", &digest[..32])
    }

    fn seal(&self, key: &Key, id: &str, item: &Item) -> AppResult<String> {
        let plain = serde_json::to_vec(item).map_err(AppError::storage)?;
        self.cipher.seal_with(key, id, &plain)
    }

    fn vault_file(&self, team: &Team, keys: &[Key], password: &str) -> AppResult<String> {
        let info = VaultInfo {
            version: VERSION,
            id: team.id.clone(),
            name: team.name.clone(),
            secrets: team.secrets,
            keys: keys.iter().map(|k| B64.encode(k)).collect(),
        };
        let plain = serde_json::to_vec(&info).map_err(AppError::storage)?;
        serde_json::to_string_pretty(&VaultFile {
            key_id: self.key_id(&keys[0]),
            sealed: self.cipher.seal(password, &plain)?,
        })
        .map_err(AppError::storage)
    }

    fn open_vault(&self, files: &TeamFiles, password: &str) -> AppResult<(VaultInfo, Vec<Key>)> {
        let file = vault_of(files)?;
        let plain = self.cipher.open(password, &file.sealed).map_err(|_| {
            AppError::validation(crate::i18n::tr(
                "Senha do cofre incorreta",
                "Wrong vault password",
            ))
        })?;
        let info: VaultInfo = serde_json::from_slice(&plain).map_err(|_| unknown_format())?;
        if info.version > VERSION || Uuid::parse_str(&info.id).is_err() {
            return Err(unknown_format());
        }
        let keys = decode_keys(info.keys.iter().map(String::as_str)).ok_or_else(unknown_format)?;
        Ok((info, keys))
    }

    fn read(&self, team: &Team, keys: &[Key]) -> AppResult<There> {
        let files = self.store.pull(&team.id, &team.location)?;
        if vault_of(&files)?.key_id != self.key_id(&keys[0]) || team.key_id != self.key_id(&keys[0])
        {
            return Err(locked(team));
        }
        let (mut items, mut unreadable) = (BTreeMap::new(), BTreeSet::new());
        for (name, sealed) in &files {
            let Some(id) = item_of(name) else { continue };
            let item = keys
                .iter()
                .find_map(|k| self.cipher.open_with(k, id, sealed))
                .and_then(|plain| serde_json::from_slice::<Item>(&plain).ok())
                .filter(|item| self.belongs(keys, id, item));
            match item {
                Some(i) => drop(items.insert(id.to_string(), i)),
                None => drop(unreadable.insert(id.to_string())),
            }
        }
        Ok(There {
            files,
            items,
            unreadable,
        })
    }

    /// O nome do arquivo e o que há dentro têm de falar do mesmo item.
    fn belongs(&self, keys: &[Key], id: &str, item: &Item) -> bool {
        match item {
            Item::Deleted { .. } => true,
            Item::Host { host, .. } => id == format!("h-{}", host.id.0),
            Item::Group { group } => id == self.group_id(keys, &group.path),
            Item::Key { key, .. } => id == format!("k-{}", key.id()),
            Item::Identity { identity, .. } => id == format!("i-{}", identity.id()),
            Item::Snippet { snippet } => id == format!("s-{}", snippet.id()),
        }
    }

    /// Um grupo que ainda não é de outro cofre. Ao entrar (`files`), também não pode ter
    /// hosts daqui, que iriam para a equipe sem ninguém pedir.
    fn free_group(&self, path: &str, files: Option<&TeamFiles>) -> AppResult<String> {
        let path = normalize_group(path).ok_or_else(|| {
            AppError::validation(crate::i18n::tr(
                "Dê um nome ao grupo",
                "Give the group a name",
            ))
        })?;
        if self
            .repos
            .teams
            .list()?
            .iter()
            .any(|t| overlap(&t.group, &path))
        {
            return Err(nested());
        }
        if let Some(files) = files {
            let mine = self.repos.hosts.list()?.into_iter().find(|h| {
                h.group.as_deref().is_some_and(|g| in_group(g, &path))
                    && !files.contains_key(&file_of(&format!("h-{}", h.id.0)))
            });
            if let Some(h) = mine {
                return Err(has_hosts(&path, &h.label));
            }
        }
        Ok(path)
    }
}

fn plain_group(path: &str) -> Group {
    Group {
        path: path.to_string(),
        ..Default::default()
    }
}

#[derive(Default)]
struct Here {
    items: BTreeMap<String, Item>,
    /// Hosts que existem aqui, fora do grupo do cofre.
    elsewhere: BTreeSet<String>,
}

/// Todos os itens destes tipos que algum dos lados conhece, grupos antes dos hosts.
fn ids(
    here: &BTreeMap<String, Item>,
    there: &There,
    team: &Team,
    kinds: &[&str],
) -> BTreeSet<String> {
    here.keys()
        .chain(there.items.keys())
        .chain(team.bases.keys())
        .filter(|id| kinds.iter().any(|k| id.starts_with(k)))
        .cloned()
        .collect()
}

fn kind_of(id: &str) -> &'static str {
    match &id[..2] {
        "h-" => "host",
        "g-" => "group",
        "k-" => "key",
        "i-" => "identity",
        _ => "snippet",
    }
}

fn file_of(id: &str) -> String {
    format!("items/{id}.json")
}

fn item_of(file: &str) -> Option<&str> {
    let id = file.strip_prefix("items/")?.strip_suffix(".json")?;
    ["g-", "h-", "k-", "i-", "s-"]
        .iter()
        .any(|k| id.starts_with(k))
        .then_some(id)
}

fn relative(path: &str, root: &str) -> String {
    path[root.len()..].trim_start_matches('/').to_string()
}

fn absolute(path: &str, root: &str) -> String {
    normalize_group(&format!("{root}/{path}")).unwrap_or_else(|| root.to_string())
}

fn rebased(path: &str, from: &str, to: Option<&str>) -> String {
    absolute(&relative(path, from), to.unwrap_or(""))
}

fn overlap(a: &str, b: &str) -> bool {
    in_group(a, b) || in_group(b, a)
}

/// As mesmas regras do formulário: o que vem do cofre foi escrito em outro computador.
fn checked_host(host: Host) -> AppResult<Host> {
    let d = HostDraft {
        label: host.label,
        hostname: host.hostname,
        port: host.port,
        username: host.username,
        auth: host.auth,
        group: Some("x".into()),
        options: host.options,
    }
    .validated()?;
    Ok(Host {
        id: HostId(host.id.0),
        label: d.label,
        hostname: d.hostname,
        port: d.port,
        username: d.username,
        auth: d.auth,
        options: d.options,
        ..host
    })
}

fn checked(location: TeamLocation) -> AppResult<TeamLocation> {
    let clean = |s: String| s.trim().to_string();
    let location = match location {
        TeamLocation::Folder { path } => TeamLocation::Folder { path: clean(path) },
        TeamLocation::Git { url } => TeamLocation::Git { url: clean(url) },
    };
    match &location {
        TeamLocation::Folder { path: s } | TeamLocation::Git { url: s }
            if s.is_empty() || s.starts_with('-') =>
        {
            Err(AppError::validation(crate::i18n::tr(
                "Informe onde o cofre fica",
                "Enter where the vault is",
            )))
        }
        // O endereço fica nos dados do app, sem cifra.
        TeamLocation::Git { url } if has_login(url) => Err(AppError::validation(crate::i18n::tr(
            "Tire a senha do endereço: o Git usa o login que já tem neste computador",
            "Take the password out of the address: Git uses the login it already has on this computer",
        ))),
        _ => Ok(location),
    }
}

/// `https://user:token@host/…`. Em `git@host:repo` não há segredo.
fn has_login(url: &str) -> bool {
    url.split_once("://")
        .and_then(|(_, rest)| rest.split('/').next())
        .and_then(|authority| authority.rsplit_once('@'))
        .is_some_and(|(login, _)| login.contains(':') || url.starts_with("http"))
}

fn check_password(password: &str) -> AppResult<()> {
    if password.chars().count() < MIN_PASSWORD {
        return Err(AppError::validation(crate::trf!(
            "Use uma senha de ao menos {MIN_PASSWORD} caracteres no cofre de equipe",
            "Use a password of at least {MIN_PASSWORD} characters for the team vault"
        )));
    }
    Ok(())
}

fn decode_keys<'a>(texts: impl Iterator<Item = &'a str>) -> Option<Vec<Key>> {
    let keys: Option<Vec<Key>> = texts.map(|t| B64.decode(t).ok()?.try_into().ok()).collect();
    keys.filter(|k| !k.is_empty())
}

fn vault_of(files: &TeamFiles) -> AppResult<VaultFile> {
    let text = files.get(VAULT).ok_or_else(|| {
        AppError::validation(crate::i18n::tr(
            "Não há um cofre de equipe neste lugar",
            "There is no team vault in this place",
        ))
    })?;
    serde_json::from_str(text).map_err(|_| unknown_format())
}

fn locked(team: &Team) -> AppError {
    AppError::TeamLocked {
        team_id: team.id.clone(),
        name: team.name.clone(),
    }
}

fn unknown_format() -> AppError {
    AppError::validation(crate::i18n::tr(
        "Este cofre de equipe não pôde ser lido. Atualize o Kestrel.",
        "This team vault couldn't be read. Update Kestrel.",
    ))
}

fn other_vault() -> AppError {
    AppError::validation(crate::i18n::tr(
        "Neste lugar agora há outro cofre",
        "There is now another vault in this place",
    ))
}

fn nested() -> AppError {
    AppError::validation(crate::i18n::tr(
        "Este grupo já é de um cofre de equipe, ou contém um. Escolha outro.",
        "This group already belongs to a team vault, or contains one. Choose another one.",
    ))
}

fn has_hosts(group: &str, host: &str) -> AppError {
    AppError::validation(crate::trf!(
        "O grupo \"{group}\" já tem hosts seus, como \"{host}\", que iriam para a equipe. Escolha outro grupo.",
        "The group \"{group}\" already has hosts of yours, such as \"{host}\", which would go to the team. Choose another group."
    ))
}

fn raced() -> AppError {
    AppError::validation(crate::i18n::tr(
        "Outras pessoas estão gravando neste cofre agora. Tente de novo.",
        "Other people are saving to this vault now. Try again.",
    ))
}

#[cfg(test)]
#[path = "team_service_tests.rs"]
mod tests;
