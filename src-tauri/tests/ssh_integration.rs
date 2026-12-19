//! Teste de ponta a ponta contra um servidor OpenSSH de verdade.
//!
//! Passa pelas camadas reais de aplicação e infraestrutura (JSON, known_hosts, russh, SFTP).
//! Só roda quando as variáveis abaixo existem; veja o README ("Testes").
//!
//!   KESTREL_IT_HOST=127.0.0.1 KESTREL_IT_PORT=2222 \
//!   KESTREL_IT_USER=kestreltest KESTREL_IT_PASSWORD=... \
//!   KESTREL_IT_KEY=/caminho/chave KESTREL_IT_KEY_PASSPHRASE=... \
//!   cargo test --test ssh_integration -- --nocapture

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
    time::Duration,
};

use kestrel_lib::application::{
    host_service::SecretChange,
    ports::{HostRepository, KnownHostsStore, SecretStore, SessionSink},
    session_service::OpenSessionRequest,
    HostService, SessionService,
};
use kestrel_lib::domain::{
    host::{AuthMethod, HostDraft, HostId},
    known_host::HostKey,
    session::{PtySize, SessionEnded},
    AppError,
};
use kestrel_lib::infrastructure::{
    known_hosts_file::KnownHostsFile, persistence::JsonHostRepository, ssh::RusshConnector,
};

/// Cofre em memória (o container de CI não tem Secret Service).
#[derive(Default)]
struct TestSecrets(Mutex<HashMap<String, String>>);
impl SecretStore for TestSecrets {
    fn get(&self, h: &HostId) -> kestrel_lib::domain::AppResult<Option<String>> {
        Ok(self.0.lock().unwrap().get(&h.0).cloned())
    }
    fn set(&self, h: &HostId, s: &str) -> kestrel_lib::domain::AppResult<()> {
        self.0.lock().unwrap().insert(h.0.clone(), s.into());
        Ok(())
    }
    fn delete(&self, h: &HostId) -> kestrel_lib::domain::AppResult<()> {
        self.0.lock().unwrap().remove(&h.0);
        Ok(())
    }
}

#[derive(Default)]
struct Collector {
    out: Mutex<Vec<u8>>,
    ended: Mutex<Option<SessionEnded>>,
}
impl SessionSink for Collector {
    fn on_data(&self, b: &[u8]) {
        self.out.lock().unwrap().extend_from_slice(b);
    }
    fn on_end(&self, e: SessionEnded) {
        *self.ended.lock().unwrap() = Some(e);
    }
}
impl Collector {
    fn text(&self) -> String {
        String::from_utf8_lossy(&self.out.lock().unwrap()).into_owned()
    }
    async fn wait_for(&self, needle: &str) {
        for _ in 0..100 {
            if self.text().contains(needle) {
                return;
            }
            tokio::time::sleep(Duration::from_millis(50)).await;
        }
        panic!("não apareceu {needle:?} na saída:\n{}", self.text());
    }
}

struct Env {
    host: String,
    port: u16,
    user: String,
    password: String,
    key: String,
    key_pass: String,
}

fn env() -> Option<Env> {
    let v = |k: &str| std::env::var(k).ok();
    Some(Env {
        host: v("KESTREL_IT_HOST")?,
        port: v("KESTREL_IT_PORT")?.parse().ok()?,
        user: v("KESTREL_IT_USER")?,
        password: v("KESTREL_IT_PASSWORD")?,
        key: v("KESTREL_IT_KEY")?,
        key_pass: v("KESTREL_IT_KEY_PASSPHRASE")?,
    })
}

fn req(host_id: &HostId) -> OpenSessionRequest {
    OpenSessionRequest {
        host_id: host_id.clone(),
        size: PtySize {
            cols: 100,
            rows: 30,
        },
        secret: None,
        remember_secret: false,
        accept_fingerprint: None,
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn ponta_a_ponta_com_openssh() {
    let Some(e) = env() else {
        eprintln!("pulado: defina KESTREL_IT_* para rodar");
        return;
    };
    let dir = std::env::temp_dir().join(format!("kestrel-it-{}", uuid::Uuid::new_v4()));
    let repo: Arc<dyn HostRepository> = Arc::new(JsonHostRepository::open(&dir).unwrap());
    let known = Arc::new(KnownHostsFile::new(dir.join("known_hosts")));
    let hosts = Arc::new(HostService::new(repo, Arc::new(TestSecrets::default())));
    let sessions = SessionService::new(hosts.clone(), Arc::new(RusshConnector::new(known.clone())));

    let draft = |auth| HostDraft {
        label: "teste".into(),
        hostname: e.host.clone(),
        port: e.port,
        username: e.user.clone(),
        auth,
        group: Some("CI".into()),
    };

    // 1) Senha: sem segredo salvo, o backend pede a senha.
    let h = hosts
        .create(draft(AuthMethod::Password), SecretChange::Keep)
        .unwrap();
    let sink = Arc::new(Collector::default());
    let err = sessions.open(req(&h.id), sink.clone()).await.unwrap_err();
    assert!(
        matches!(err, AppError::SecretRequired { ref host_id } if host_id == &h.id.0),
        "{err:?}"
    );
    println!("ok: pede senha quando não há uma salva");

    // 2) Servidor desconhecido: devolve a impressão digital e não grava nada.
    let mut r = req(&h.id);
    r.secret = Some(e.password.clone());
    let err = sessions.open(r.clone(), sink.clone()).await.unwrap_err();
    let fp = match err {
        AppError::HostKeyUnknown { fingerprint, .. } => fingerprint,
        other => panic!("esperava HostKeyUnknown, veio {other:?}"),
    };
    assert!(known.list().unwrap().is_empty());
    println!("ok: servidor novo exige aprovação ({fp})");

    // 3) Aprovando a impressão digital e pedindo para lembrar a senha.
    r.accept_fingerprint = Some(fp.clone());
    r.remember_secret = true;
    let sid = sessions
        .open(r, sink.clone())
        .await
        .expect("conectar")
        .session_id;
    assert_eq!(known.list().unwrap().len(), 1);
    assert!(hosts.get(&h.id).unwrap().has_saved_secret);
    println!("ok: conectou, gravou known_hosts e a senha no cofre");

    // 4) Terminal interativo + redimensionamento.
    sessions
        .write(&sid, b"echo kestrel-$((40+2)); tput cols\n".to_vec())
        .await
        .unwrap();
    sink.wait_for("kestrel-42").await;
    sink.wait_for("100").await;
    sessions
        .resize(
            &sid,
            PtySize {
                cols: 132,
                rows: 40,
            },
        )
        .await
        .unwrap();
    sessions.write(&sid, b"tput cols\n".to_vec()).await.unwrap();
    sink.wait_for("132").await;
    println!("ok: shell responde e o PTY foi redimensionado para 132 colunas");

    // 5) SFTP na mesma conexão.
    let home = sessions.sftp_home(&sid).await.unwrap();
    let local = dir.join("up.txt");
    std::fs::write(&local, b"ola do kestrel").unwrap();
    let remote = format!("{home}/kestrel-it.txt");
    assert_eq!(
        sessions
            .sftp_upload(&sid, local.to_str().unwrap(), &remote)
            .await
            .unwrap(),
        14
    );
    let list = sessions.sftp_list(&sid, &home).await.unwrap();
    assert!(list
        .iter()
        .any(|x| x.name == "kestrel-it.txt" && x.size == 14 && !x.is_dir));
    let back = dir.join("down.txt");
    sessions
        .sftp_download(&sid, &remote, back.to_str().unwrap())
        .await
        .unwrap();
    assert_eq!(std::fs::read(&back).unwrap(), b"ola do kestrel");
    sessions
        .sftp_mkdir(&sid, &format!("{home}/kestrel-dir"))
        .await
        .unwrap();
    sessions
        .sftp_remove(&sid, &format!("{home}/kestrel-dir"), true)
        .await
        .unwrap();
    sessions.sftp_remove(&sid, &remote, false).await.unwrap();
    println!("ok: SFTP enviou, listou, baixou e apagou ({home})");

    // 6) `exit` encerra a sessão e o serviço a remove sozinho.
    sessions.write(&sid, b"exit 3\n".to_vec()).await.unwrap();
    for _ in 0..100 {
        if sink.ended.lock().unwrap().is_some() {
            break;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    assert_eq!(
        sink.ended.lock().unwrap().as_ref().unwrap().exit_status,
        Some(3)
    );
    assert!(matches!(
        sessions.write(&sid, vec![b'x']).await,
        Err(AppError::SessionNotFound { .. })
    ));
    println!("ok: exit 3 chegou como fim de sessão com código 3");

    // 7) Senha errada.
    let bad = hosts
        .create(
            draft(AuthMethod::Password),
            SecretChange::Set("errada".into()),
        )
        .unwrap();
    let err = sessions
        .open(req(&bad.id), Arc::new(Collector::default()))
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::AuthFailed), "{err:?}");
    println!("ok: senha errada vira AuthFailed");

    // 8) Chave privada com passphrase.
    let kh = hosts
        .create(
            draft(AuthMethod::PrivateKey {
                key_path: e.key.clone(),
            }),
            SecretChange::Keep,
        )
        .unwrap();
    let err = sessions
        .open(req(&kh.id), Arc::new(Collector::default()))
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::SecretRequired { .. }), "{err:?}");
    let mut r = req(&kh.id);
    r.secret = Some(e.key_pass.clone());
    let sink2 = Arc::new(Collector::default());
    let sid2 = sessions
        .open(r, sink2.clone())
        .await
        .expect("conectar com chave")
        .session_id;
    sessions.write(&sid2, b"whoami\n".to_vec()).await.unwrap();
    sink2.wait_for(&e.user).await;
    sessions.close(&sid2).await.unwrap();
    println!("ok: chave ed25519 com passphrase autenticou");

    // 9) Chave do servidor trocada: bloqueia.
    let entry = &known.list().unwrap()[0];
    known
        .remove(&entry.pattern, &entry.key.fingerprint)
        .unwrap();
    let fake = HostKey {
        algorithm: "ssh-ed25519".into(),
        openssh: "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGti2hCc1W+OGaTalIb0CgWDY+rKvou+FYSado7Z6jSR"
            .into(),
        fingerprint: String::new(),
    };
    known.add(&entry.pattern, &fake).unwrap();
    let err = sessions
        .open(req(&h.id), Arc::new(Collector::default()))
        .await
        .unwrap_err();
    assert!(matches!(err, AppError::HostKeyChanged { .. }), "{err:?}");
    println!("ok: chave trocada é bloqueada como HostKeyChanged");

    let _ = std::fs::remove_dir_all(dir);
}
