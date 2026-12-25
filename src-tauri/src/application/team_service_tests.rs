use std::path::{Path, PathBuf};

use super::*;
use crate::domain::snippet::Snippet;
use crate::infrastructure::{
    persistence::MemoryRepository, secrets::MemorySecretStore, team_files::TeamDirs,
    vault_cipher::PasswordCipher,
};

const PASSWORD: &str = "uma senha bem longa";

/// Um computador da equipe.
struct Pc {
    teams: TeamService,
    secrets: Arc<MemorySecretStore>,
}

fn temp() -> PathBuf {
    let dir = std::env::temp_dir().join(format!("kestrel-team-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

fn pc(dir: &Path) -> Pc {
    let secrets = Arc::new(MemorySecretStore::default());
    Pc {
        teams: TeamService::new(
            TeamRepositories {
                teams: Arc::new(MemoryRepository::default()),
                hosts: Arc::new(MemoryRepository::default()),
                groups: Arc::new(MemoryRepository::default()),
                keys: Arc::new(MemoryRepository::default()),
                identities: Arc::new(MemoryRepository::default()),
                snippets: Arc::new(MemoryRepository::default()),
            },
            secrets.clone(),
            Arc::new(PasswordCipher),
            Arc::new(TeamDirs::new(
                dir.join(format!("clones-{}", Uuid::new_v4())),
            )),
        ),
        secrets,
    }
}

fn host(id: &str, group: &str) -> Host {
    serde_json::from_value(serde_json::json!({
        "id": id, "label": id, "hostname": format!("{id}.example.com"), "port": 22,
        "username": "deploy", "auth": { "type": "password" }, "group": group,
        "hasSavedSecret": false, "createdAt": 1, "updatedAt": 1
    }))
    .unwrap()
}

impl Pc {
    fn put(&self, h: Host) {
        self.teams.repos.hosts.upsert(h).unwrap();
    }
    fn with_secret(&self, mut h: Host, secret: &str) {
        h.has_saved_secret = true;
        self.secrets
            .set(&secret_key::host(&h.id.0), secret)
            .unwrap();
        self.put(h);
    }
    fn get(&self, id: &str) -> Option<Host> {
        self.teams.repos.hosts.get(id).unwrap()
    }
    fn edit(&self, id: &str, name: &str) {
        let mut h = self.get(id).unwrap();
        h.hostname = name.into();
        self.put(h);
    }
    fn id(&self) -> String {
        self.teams.list().unwrap()[0].id.clone()
    }
    fn sync(&self) -> SyncReport {
        self.choose(&[])
    }
    fn choose(&self, choices: &[(&str, Choice)]) -> SyncReport {
        let choices = choices.iter().map(|(i, c)| (i.to_string(), *c)).collect();
        self.teams.sync(&self.id(), &choices, false).unwrap()
    }
    fn secret_of(&self, id: &str) -> Option<String> {
        self.secrets.get(&secret_key::host(id)).unwrap()
    }
}

fn folder(dir: &Path) -> TeamLocation {
    TeamLocation::Folder {
        path: dir.to_string_lossy().into_owned(),
    }
}

fn create(pc: &Pc, at: TeamLocation, secrets: bool) -> SyncReport {
    let new = NewTeam {
        name: "Ops".into(),
        location: at,
        group: "Prod".into(),
        secrets,
    };
    pc.teams.create(new, PASSWORD).unwrap()
}

fn join(pc: &Pc, at: TeamLocation) -> SyncReport {
    pc.teams.join(at, PASSWORD, None).unwrap()
}

/// Ana cria com um host; Bia entra. Bia usa o grupo `Ops`, e Ana, `Prod`.
fn pair(dir: &Path) -> (Pc, Pc) {
    let (ana, bia) = (pc(dir), pc(dir));
    ana.with_secret(host("web", "Prod/Web"), "s3nha");
    create(&ana, folder(dir), true);
    join(&bia, folder(dir));
    (ana, bia)
}

#[test]
fn leva_hosts_senhas_chaves_e_snippets() {
    let dir = temp();
    let (ana, bia) = (pc(&dir), pc(&dir));
    let r = &ana.teams.repos;
    r.identities
        .upsert(
            serde_json::from_value(serde_json::json!({
                "id": "ident", "label": "Deploy", "username": "deploy",
                "keyId": "key", "hasPassword": true
            }))
            .unwrap(),
        )
        .unwrap();
    r.keys
        .upsert(
            serde_json::from_value(serde_json::json!({
                "id": "key", "label": "Chave", "algorithm": "ssh-ed25519", "publicKey": "pub",
                "fingerprint": "fp", "hasPassphrase": true, "createdAt": 1
            }))
            .unwrap(),
        )
        .unwrap();
    r.snippets
        .upsert(
            serde_json::from_value::<Snippet>(serde_json::json!({
                "id": "snip", "name": "Entrar", "command": "uptime", "hostIds": ["fora"]
            }))
            .unwrap(),
        )
        .unwrap();
    ana.secrets
        .set(&secret_key::private_key("key"), "PEM SECRETO")
        .unwrap();
    ana.secrets
        .set(&secret_key::passphrase("key"), "frase")
        .unwrap();
    ana.secrets
        .set(&secret_key::identity("ident"), "s3nha")
        .unwrap();
    let mut h = host("web", "Prod/Web");
    h.auth = AuthMethod::Identity {
        identity_id: "ident".into(),
    };
    h.options.startup_snippet_id = Some("snip".into());
    h.options.jump_host_ids = vec![HostId("fora".into())];
    ana.put(h);
    ana.put(host("fora", "Pessoal"));

    let sent = create(&ana, folder(&dir), true);
    assert_eq!(sent.warnings.len(), 1, "o salto está fora do cofre");
    join(&bia, folder(&dir));
    let there = &bia.teams.repos;
    assert_eq!(bia.get("web").unwrap().group.as_deref(), Some("Ops/Web"));
    assert!(bia.get("fora").is_none());
    assert_eq!(
        there.identities.list().unwrap(),
        r.identities.list().unwrap()
    );
    assert_eq!(there.keys.list().unwrap(), r.keys.list().unwrap());
    assert!(there
        .snippets
        .get("snip")
        .unwrap()
        .unwrap()
        .host_ids
        .is_empty());
    for name in [
        secret_key::private_key("key"),
        secret_key::passphrase("key"),
        secret_key::identity("ident"),
    ] {
        assert_eq!(
            bia.secrets.get(&name).unwrap(),
            ana.secrets.get(&name).unwrap()
        );
    }

    // Nada legível no lugar compartilhado, nem nomes de host.
    let files = TeamDirs::new(dir.join("x"))
        .pull("x", &folder(&dir))
        .unwrap();
    assert!(files.len() >= 6);
    for (name, text) in &files {
        for word in ["example.com", "PEM", "s3nha", "deploy", "Prod", "Ops"] {
            assert!(
                !text.contains(word) && !name.contains(word),
                "{word} em {name}"
            );
        }
    }
    // Sem mudança, nada vai nem volta.
    let quiet = bia.sync();
    assert!(quiet.sent.is_empty() && quiet.received.is_empty() && quiet.conflicts.is_empty());

    // Ninguém mais usa a identidade: sai dos dois lados.
    let mut h = ana.get("web").unwrap();
    h.auth = AuthMethod::Agent;
    ana.put(h);
    ana.sync();
    bia.sync();
    assert!(there.identities.list().unwrap().is_empty());
    assert!(there.keys.list().unwrap().is_empty());
    assert_eq!(
        bia.secrets.get(&secret_key::private_key("key")).unwrap(),
        None
    );
    // De Ana não se apaga: a chave é dela.
    assert_eq!(r.keys.list().unwrap().len(), 1);
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn edicoes_exclusoes_e_conflitos() {
    let dir = temp();
    let (ana, bia) = pair(&dir);
    assert_eq!(bia.secret_of("web").as_deref(), Some("s3nha"));

    // O que é de cada pessoa não viaja nem se perde.
    let mut h = bia.get("web").unwrap();
    h.options.favorite = true;
    h.last_connected_at = Some(9);
    bia.put(h);
    assert!(bia.sync().sent.is_empty());
    ana.edit("web", "novo.example.com");
    ana.sync();
    assert_eq!(bia.sync().received, ["web"]);
    let h = bia.get("web").unwrap();
    assert_eq!(
        (h.hostname.as_str(), h.options.favorite),
        ("novo.example.com", true)
    );
    assert_eq!(h.last_connected_at, Some(9));

    // Os dois mudaram: nada é sobrescrito até alguém escolher.
    ana.edit("web", "a.example.com");
    bia.edit("web", "b.example.com");
    ana.sync();
    let r = bia.sync();
    assert_eq!((r.conflicts.len(), r.conflicts[0].kind), (1, "host"));
    assert_eq!(bia.get("web").unwrap().hostname, "b.example.com");
    bia.choose(&[("h-web", Choice::Mine)]);
    ana.sync();
    assert_eq!(ana.get("web").unwrap().hostname, "b.example.com");

    // Excluído lá e mudado aqui também é conflito.
    ana.teams.repos.hosts.delete("web").unwrap();
    assert_eq!(ana.sync().deleted_there, ["web"]);
    bia.edit("web", "c.example.com");
    let r = bia.sync();
    assert!(r.conflicts[0].deleted_there && !r.conflicts[0].deleted_here);
    let r = bia.choose(&[("h-web", Choice::Theirs)]);
    assert_eq!(r.deleted_here, ["web"]);
    assert!(bia.get("web").is_none());
    assert_eq!(bia.secret_of("web"), None);
    // E não volta.
    assert!(ana.sync().received.is_empty());
    assert!(ana.get("web").is_none());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn muitas_exclusoes_pedem_confirmacao() {
    let dir = temp();
    let (ana, bia) = pair(&dir);
    for i in 0..8 {
        ana.put(host(&format!("h{i}"), "Prod"));
    }
    ana.sync();
    bia.sync();
    for i in 0..8 {
        ana.teams.repos.hosts.delete(&format!("h{i}")).unwrap();
    }
    let r = ana.sync();
    assert_eq!((r.ask_deletions.len(), r.deleted_there.len()), (8, 0));
    assert!(bia.sync().deleted_here.is_empty());
    let r = ana.teams.sync(&ana.id(), &BTreeMap::new(), true).unwrap();
    assert_eq!(r.deleted_there.len(), 8);
    assert_eq!(bia.sync().ask_deletions.len(), 8);
    assert!(bia.get("h0").is_some());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn pasta_vazia_ou_fora_do_ar_nao_apaga_nada() {
    let dir = temp();
    let (ana, _) = pair(&dir);
    let items = dir.join("kestrel-team/items");
    std::fs::rename(&items, dir.join("longe")).unwrap();
    let r = ana.sync();
    assert!(r.deleted_here.is_empty() && !r.sent.is_empty());
    // Um arquivo estragado fica como está, e o host daqui também.
    std::fs::write(items.join("h-web.json"), "lixo").unwrap();
    assert_eq!(ana.sync().warnings.len(), 1);
    assert_eq!(
        std::fs::read_to_string(items.join("h-web.json")).unwrap(),
        "lixo"
    );
    assert!(ana.get("web").is_some());
    std::fs::remove_dir_all(&dir).unwrap();
    assert!(ana.teams.sync(&ana.id(), &BTreeMap::new(), false).is_err());
    assert!(ana.get("web").is_some());
}

#[test]
fn trocar_a_senha_tranca_quem_nao_sabe_a_nova() {
    let dir = temp();
    let (ana, bia) = pair(&dir);
    assert!(ana.teams.change_password(&ana.id(), "curta").is_err());
    bia.edit("web", "b.example.com");
    ana.teams
        .change_password(&ana.id(), "outra senha comprida")
        .unwrap();
    assert!(ana.sync().sent.is_empty());
    let sync = || bia.teams.sync(&bia.id(), &BTreeMap::new(), false);
    assert!(matches!(sync(), Err(AppError::TeamLocked { .. })));
    assert!(bia.teams.unlock(&bia.id(), PASSWORD).is_err());
    bia.teams.unlock(&bia.id(), "outra senha comprida").unwrap();
    // As bases continuam valendo: só a mudança dela vai, sem conflito.
    let r = bia.sync();
    assert_eq!(
        (r.sent.as_slice(), r.conflicts.len()),
        (["web".to_string()].as_slice(), 0)
    );
    ana.sync();
    assert_eq!(ana.get("web").unwrap().hostname, "b.example.com");
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn sem_segredos_cada_um_usa_o_seu_login() {
    let dir = temp();
    let (ana, bia) = (pc(&dir), pc(&dir));
    ana.with_secret(host("web", "Prod"), "da ana");
    create(&ana, folder(&dir), false);
    join(&bia, folder(&dir));
    assert_eq!(bia.secret_of("web"), None);
    assert!(!bia.get("web").unwrap().has_saved_secret);
    let mut h = bia.get("web").unwrap();
    h.auth = AuthMethod::Agent;
    bia.put(h);
    assert!(bia.sync().sent.is_empty());
    ana.edit("web", "novo.example.com");
    ana.sync();
    bia.sync();
    let h = bia.get("web").unwrap();
    assert_eq!(
        (h.hostname.as_str(), h.auth),
        ("novo.example.com", AuthMethod::Agent)
    );
    assert_eq!(ana.secret_of("web").as_deref(), Some("da ana"));
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn renomear_o_grupo_nao_exclui_hosts() {
    let dir = temp();
    let (ana, bia) = pair(&dir);
    let service = crate::application::HostService::new(
        ana.teams.repos.hosts.clone(),
        ana.teams.repos.groups.clone(),
        ana.secrets.clone(),
    );
    let rename = |from: &str, to: &str| {
        ana.teams.moving_group(from, Some(to), || {
            service.save_group(Some(from.into()), plain_group(to))
        })
    };
    rename("Prod", "Clientes/Prod").unwrap();
    assert!(ana.sync().deleted_there.is_empty());
    assert_eq!(
        ana.get("web").unwrap().group.as_deref(),
        Some("Clientes/Prod/Web")
    );
    // Por cima de um grupo com hosts pessoais, eles iriam para a equipe.
    ana.put(host("meu", "Pessoal"));
    assert!(rename("Clientes/Prod", "Pessoal").is_err());
    assert!(ana.teams.check_group_delete("Clientes/Prod").is_err());
    ana.teams
        .moving_group("Clientes", None, || service.delete_group("Clientes"))
        .unwrap();
    assert_eq!(ana.teams.list().unwrap()[0].group, "Prod");
    assert!(ana.sync().deleted_there.is_empty());
    assert!(bia.get("web").is_some());
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn entrar_nao_leva_hosts_pessoais_e_sair_deixa_tudo() {
    let dir = temp();
    let (ana, bia) = pair(&dir);
    let caio = pc(&dir);
    caio.put(host("meu", "Ops"));
    assert!(caio.teams.join(folder(&dir), PASSWORD, None).is_err());
    assert!(caio
        .teams
        .join(folder(&dir), "senha errada mesmo", None)
        .is_err());
    assert!(caio.teams.list().unwrap().is_empty());
    let r = caio
        .teams
        .join(folder(&dir), PASSWORD, Some("Equipe".into()));
    assert!(r.unwrap().sent.is_empty());
    assert!(caio
        .teams
        .join(folder(&dir), PASSWORD, Some("X".into()))
        .is_err());
    bia.teams.leave(&bia.id()).unwrap();
    assert!(bia.get("web").is_some());
    assert!(ana.sync().deleted_here.is_empty());
    for url in [
        "https://ana:t@git.example.com/x",
        "https://tok@git.example.com/x",
        "-x",
        " ",
    ] {
        assert!(
            checked(TeamLocation::Git { url: url.into() }).is_err(),
            "{url}"
        );
    }
    for url in ["git@git.example.com:x.git", "ssh://git@git.example.com/x"] {
        assert!(
            checked(TeamLocation::Git { url: url.into() }).is_ok(),
            "{url}"
        );
    }
    std::fs::remove_dir_all(dir).unwrap();
}

#[test]
fn pelo_git_dois_ao_mesmo_tempo() {
    let dir = temp();
    std::process::Command::new("git")
        .args(["init", "-q", "--bare"])
        .arg(dir.join("repo.git"))
        .status()
        .unwrap();
    let at = TeamLocation::Git {
        url: dir.join("repo.git").to_string_lossy().into_owned(),
    };
    let (ana, bia) = (pc(&dir), pc(&dir));
    ana.with_secret(host("web", "Prod"), "s3nha");
    create(&ana, at.clone(), true);
    join(&bia, at);
    for (p, name, group) in [(&ana, "a", "Prod"), (&bia, "b", "Ops")] {
        for i in 0..3 {
            p.put(host(&format!("{name}{i}"), group));
        }
    }
    std::thread::scope(|s| {
        s.spawn(|| ana.sync());
        s.spawn(|| bia.sync());
    });
    ana.sync();
    bia.sync();
    for p in [&ana, &bia] {
        assert_eq!(p.teams.repos.hosts.list().unwrap().len(), 7);
    }
    assert_eq!(bia.secret_of("web").as_deref(), Some("s3nha"));
    std::fs::remove_dir_all(dir).unwrap();
}
