//! Teste de ponta a ponta contra um servidor OpenSSH de verdade.
//!
//! Passa pelas camadas reais de aplicação e infraestrutura (JSON, known_hosts, russh, SFTP).
//! Só roda quando as variáveis abaixo existem; veja o README ("Testes").
//!
//!   KESTREL_IT_HOST=127.0.0.1 KESTREL_IT_PORT=2222 \
//!   KESTREL_IT_USER=kestreltest KESTREL_IT_PASSWORD=... \
//!   KESTREL_IT_KEY=/caminho/chave KESTREL_IT_KEY_PASSPHRASE=... \
//!   KESTREL_IT_INTERACTIVE_PORT=2223 \
//!   cargo test --test ssh_integration -- --nocapture

use std::{
    path::PathBuf,
    sync::{Arc, Mutex},
    time::Duration,
};

use async_trait::async_trait;
use tokio::io::{AsyncReadExt, AsyncWriteExt};

use kestrel_lib::application::{
    connection_service::{ConnectAnswers, TypedSecret},
    host_service::SecretChange,
    ports::{secret_key, AuthPrompt, AuthPrompter, SecretStore, SessionSink},
    session_service::{OpenSessionRequest, SessionTarget},
    transfer_service::{remove_tree, TransferProgress, TransferSink},
};
use kestrel_lib::domain::{
    activity::LogStatus,
    host::{AuthMethod, EnvVar, HostDraft, HostId, HostOptions, Protocol, Proxy, ProxyKind},
    keychain::{IdentityDraft, KeyKind},
    session::{PtySize, SessionEnded, SessionId},
    tunnel::{Tunnel, TunnelKind},
    AppError,
};
use kestrel_lib::infrastructure::secrets::MemorySecretStore;
use kestrel_lib::state::AppState;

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
        until(
            || self.text().contains(needle),
            || format!("não apareceu {needle:?} na saída:\n{}", self.text()),
        )
        .await;
    }
    async fn wait_end(&self) -> SessionEnded {
        until(
            || self.ended.lock().unwrap().is_some(),
            || "não terminou".into(),
        )
        .await;
        self.ended.lock().unwrap().clone().unwrap()
    }
}

async fn until(ok: impl Fn() -> bool, msg: impl Fn() -> String) {
    for _ in 0..200 {
        if ok() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(50)).await;
    }
    panic!("{}", msg());
}

/// Responde às perguntas do servidor com a senha e anota o que foi perguntado.
struct Answering {
    password: String,
    asked: Mutex<Vec<String>>,
}
#[async_trait]
impl AuthPrompter for Answering {
    async fn ask(&self, p: AuthPrompt) -> Option<Vec<String>> {
        let mut asked = self.asked.lock().unwrap();
        asked.extend(p.fields.iter().map(|f| f.label.clone()));
        Some(p.fields.iter().map(|_| self.password.clone()).collect())
    }
}

struct Quiet;
impl TransferSink for Quiet {
    fn on_progress(&self, _: TransferProgress) {}
}

struct Env {
    host: String,
    port: u16,
    /// Porta que só aceita o modo interativo. Opcional.
    interactive_port: Option<u16>,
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
        interactive_port: v("KESTREL_IT_INTERACTIVE_PORT").and_then(|p| p.parse().ok()),
        user: v("KESTREL_IT_USER")?,
        password: v("KESTREL_IT_PASSWORD")?,
        key: v("KESTREL_IT_KEY")?,
        key_pass: v("KESTREL_IT_KEY_PASSPHRASE")?,
    })
}

struct Lab {
    env: Env,
    dir: PathBuf,
    app: AppState,
    secrets: Arc<MemorySecretStore>,
    prompter: Arc<Answering>,
}

impl Drop for Lab {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.dir);
    }
}

impl Lab {
    /// A mesma montagem do app, com dados numa pasta temporária e cofre em memória.
    fn new() -> Option<Self> {
        let Some(env) = env() else {
            eprintln!("pulado: defina KESTREL_IT_* para rodar");
            return None;
        };
        let dir = std::env::temp_dir().join(format!("kestrel-it-{}", uuid::Uuid::new_v4()));
        let secrets = Arc::new(MemorySecretStore::default());
        let prompter = Arc::new(Answering {
            password: env.password.clone(),
            asked: Mutex::default(),
        });
        let app = AppState::build(&dir, secrets.clone(), prompter.clone()).unwrap();
        Some(Self {
            env,
            dir,
            app,
            secrets,
            prompter,
        })
    }

    fn draft(&self, auth: AuthMethod) -> HostDraft {
        HostDraft {
            label: "it".into(),
            hostname: self.env.host.clone(),
            port: self.env.port,
            username: self.env.user.clone(),
            auth,
            group: None,
            options: HostOptions::default(),
        }
    }

    fn add(&self, draft: HostDraft, secret: Option<&str>) -> HostId {
        let secret = secret.map_or(SecretChange::Keep, |s| SecretChange::Set(s.into()));
        let h = self.app.hosts.create(draft, secret, SecretChange::Keep);
        h.unwrap().id
    }

    /// Host com senha salva e a chave do servidor já aprovada.
    async fn ready_host(&self) -> HostId {
        let id = self.add(self.draft(AuthMethod::Password), Some(&self.env.password));
        let (s, _) = self.open(&id).await;
        self.app.sessions.close(&s).await.unwrap();
        id
    }

    async fn try_open(
        &self,
        id: &HostId,
        answers: &ConnectAnswers,
    ) -> Result<(SessionId, Arc<Collector>), AppError> {
        let sink = Arc::new(Collector::default());
        let r = self
            .app
            .sessions
            .open(request(id, answers.clone()), sink.clone())
            .await?;
        assert_eq!(r.warning, None);
        Ok((r.session_id, sink))
    }

    /// Abre aprovando as chaves de servidor que aparecerem.
    async fn open(&self, id: &HostId) -> (SessionId, Arc<Collector>) {
        let mut answers = ConnectAnswers::default();
        loop {
            match self.try_open(id, &answers).await {
                Ok(r) => return r,
                Err(AppError::HostKeyUnknown { fingerprint, .. })
                    if !answers.accept_fingerprints.contains(&fingerprint) =>
                {
                    answers.accept_fingerprints.push(fingerprint)
                }
                Err(e) => panic!("{e}"),
            }
        }
    }

    async fn type_in(&self, id: &SessionId, text: &str) {
        let data = text.as_bytes().to_vec();
        self.app.sessions.write(id, data).await.unwrap();
    }

    fn tunnel(&self, host: &HostId, kind: TunnelKind, port: u16, to: (&str, u16)) -> Tunnel {
        Tunnel {
            id: String::new(),
            label: String::new(),
            kind,
            host_id: host.0.clone(),
            bind_address: "127.0.0.1".into(),
            bind_port: port,
            target_host: to.0.into(),
            target_port: to.1,
        }
    }
}

fn request(id: &HostId, answers: ConnectAnswers) -> OpenSessionRequest {
    OpenSessionRequest {
        target: SessionTarget::Host {
            host_id: id.clone(),
        },
        size: PtySize {
            cols: 100,
            rows: 30,
        },
        answers,
        shell: true,
        command: None,
        record: false,
    }
}

fn typed(id: &HostId, value: &str, remember: bool) -> ConnectAnswers {
    let secret = TypedSecret {
        value: value.into(),
        remember,
    };
    ConnectAnswers {
        secrets: [(id.0.clone(), secret)].into(),
        ..Default::default()
    }
}

fn free_port() -> u16 {
    let l = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    l.local_addr().unwrap().port()
}

#[tokio::test(flavor = "multi_thread")]
async fn senha_chave_do_servidor_e_terminal() {
    let Some(lab) = Lab::new() else { return };
    let id = lab.add(lab.draft(AuthMethod::Password), None);

    // Sem senha salva, pede a senha antes de conectar.
    let none = ConnectAnswers::default();
    let e = lab.try_open(&id, &none).await.err().unwrap();
    assert!(
        matches!(
            e,
            AppError::SecretRequired {
                passphrase: false,
                ..
            }
        ),
        "{e:?}"
    );

    // Servidor novo: pede aprovação, e só aceita a impressão digital aprovada.
    let mut answers = typed(&id, &lab.env.password, true);
    let e = lab.try_open(&id, &answers).await.err().unwrap();
    let AppError::HostKeyUnknown { fingerprint, .. } = e else {
        panic!("{e:?}")
    };
    answers.accept_fingerprints = vec!["SHA256:outra".into()];
    assert!(lab.try_open(&id, &answers).await.is_err());
    answers.accept_fingerprints = vec![fingerprint];
    let (s, sink) = lab.try_open(&id, &answers).await.unwrap();
    assert!(lab.app.hosts.get(&id).unwrap().has_saved_secret);
    assert!(lab.app.hosts.get(&id).unwrap().last_connected_at.is_some());

    lab.type_in(&s, "echo oi-$((40+2)); stty size\r").await;
    sink.wait_for("oi-42").await;
    sink.wait_for("30 100").await;
    let size = PtySize { cols: 90, rows: 20 };
    lab.app.sessions.resize(&s, size).await.unwrap();
    lab.type_in(&s, "stty size\r").await;
    sink.wait_for("20 90").await;

    let os = lab.app.sessions.detect_os(&s).await.unwrap();
    assert_eq!(os.as_deref(), Some("ubuntu"));
    assert_eq!(lab.app.hosts.get(&id).unwrap().os, os);

    // Senha salva digitada pelo backend (pedido do sudo).
    lab.type_in(&s, "read -s X; [ \"$X\" = \"").await;
    lab.type_in(
        &s,
        &format!("{}\" ] && echo con\"\"fere\r", lab.env.password),
    )
    .await;
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(lab.app.sessions.write_saved_password(&s).await.unwrap());
    sink.wait_for("confere").await;

    lab.type_in(&s, "exit 7\r").await;
    assert_eq!(sink.wait_end().await.exit_status, Some(7));
    until(
        || lab.app.logs.list().unwrap()[0].status == LogStatus::Ended,
        || "histórico não encerrou".into(),
    )
    .await;

    // Senha errada.
    let e = lab
        .try_open(&id, &typed(&id, "errada", false))
        .await
        .err()
        .unwrap();
    assert!(
        matches!(
            e,
            AppError::AuthFailed {
                with_password: true,
                ..
            }
        ),
        "{e:?}"
    );

    // Chave trocada no known_hosts: bloqueia, mesmo aprovando.
    let known = lab.dir.join("known_hosts");
    let text = std::fs::read_to_string(&known).unwrap();
    let line = text.lines().next().unwrap();
    let algorithm = line.split(' ').nth(1).unwrap();
    let kind = match algorithm {
        "ssh-ed25519" => KeyKind::Ed25519,
        _ => KeyKind::EcdsaP256,
    };
    let other = lab
        .app
        .keychain
        .generate("x".into(), kind, None, false)
        .unwrap();
    let pattern = line.split(' ').next().unwrap();
    std::fs::write(&known, format!("{pattern} {}\n", other.public_key)).unwrap();
    let e = lab.try_open(&id, &answers).await.err().unwrap();
    assert!(matches!(e, AppError::HostKeyChanged { .. }), "{e:?}");
}

#[tokio::test(flavor = "multi_thread")]
async fn chaves_identidades_e_instalacao() {
    let Some(lab) = Lab::new() else { return };
    let by_password = lab.ready_host().await;

    // Arquivo com passphrase: pede, recusa a errada e aceita a certa.
    let file = lab.add(
        lab.draft(AuthMethod::PrivateKey {
            key_path: lab.env.key.clone(),
        }),
        None,
    );
    for answers in [ConnectAnswers::default(), typed(&file, "errada", false)] {
        let e = lab.try_open(&file, &answers).await.err().unwrap();
        assert!(
            matches!(
                e,
                AppError::SecretRequired {
                    passphrase: true,
                    ..
                }
            ),
            "{e:?}"
        );
    }
    let ok = lab
        .try_open(&file, &typed(&file, &lab.env.key_pass, false))
        .await;
    lab.app.sessions.close(&ok.unwrap().0).await.unwrap();

    // Chave gerada no app, instalada no servidor e usada por uma identidade.
    for kind in [KeyKind::Ed25519, KeyKind::EcdsaP384, KeyKind::Rsa2048] {
        let key = lab
            .app
            .keychain
            .generate("it".into(), kind, Some("frase".into()), true)
            .unwrap();
        let host = lab.app.hosts.resolved(&by_password).unwrap();
        let c = lab
            .app
            .connections
            .connect(&host, &Default::default())
            .await
            .unwrap();
        let out = c
            .connection
            .exec(&format!(
                "echo '{}' >> ~/.ssh/authorized_keys",
                key.public_key
            ))
            .await
            .unwrap();
        assert_eq!(out.status, Some(0));
        c.connection.disconnect().await;

        let draft = IdentityDraft {
            label: String::new(),
            username: lab.env.user.clone(),
            key_id: Some(key.id.clone()),
        };
        let identity = lab
            .app
            .keychain
            .save_identity(None, draft, SecretChange::Keep)
            .unwrap();
        let mut d = lab.draft(AuthMethod::Identity {
            identity_id: identity.id,
        });
        d.username = String::new();
        let id = lab.add(d, None);
        let (s, sink) = lab.open(&id).await;
        lab.type_in(&s, "whoami\r").await;
        sink.wait_for(&lab.env.user).await;
        lab.app.sessions.close(&s).await.unwrap();
        // Em uso: não pode ser apagada.
        assert!(lab.app.keychain.delete_key(&key.id).is_err());
    }
}

#[tokio::test(flavor = "multi_thread")]
async fn modo_interativo_e_conexao_rapida() {
    let Some(lab) = Lab::new() else { return };
    let Some(port) = lab.env.interactive_port else {
        return;
    };

    // Senha salva responde sozinha ao servidor que só aceita o modo interativo.
    let mut d = lab.draft(AuthMethod::Password);
    d.port = port;
    let id = lab.add(d, Some(&lab.env.password));
    let (s, _) = lab.open(&id).await;
    lab.app.sessions.close(&s).await.unwrap();
    assert!(lab.prompter.asked.lock().unwrap().is_empty());

    // Conexão rápida: quem responde é o usuário.
    let sink = Arc::new(Collector::default());
    let mut r = request(&id, ConnectAnswers::default());
    r.target = SessionTarget::Quick {
        username: lab.env.user.clone(),
        hostname: lab.env.host.clone(),
        port,
    };
    r.command = Some("echo rapi\"\"da".into());
    lab.app.sessions.open(r, sink.clone()).await.unwrap();
    sink.wait_for("rapida").await;
    assert_eq!(lab.prompter.asked.lock().unwrap().len(), 1);
}

#[tokio::test(flavor = "multi_thread")]
async fn salto_variaveis_e_gravacao() {
    let Some(lab) = Lab::new() else { return };
    let bastion = lab.ready_host().await;
    // Visto de dentro do salto, o servidor está na porta 22 dele mesmo.
    let mut d = lab.draft(AuthMethod::Password);
    (d.hostname, d.port) = ("localhost".into(), 22);
    d.options.jump_host_ids = vec![bastion.clone()];
    d.options.env = vec![EnvVar {
        name: "KT_X".into(),
        value: "valor".into(),
    }];
    let id = lab.add(d, Some(&lab.env.password));
    let mut answers = ConnectAnswers::default();
    let e = lab.try_open(&id, &answers).await.err().unwrap();
    let AppError::HostKeyUnknown {
        host, fingerprint, ..
    } = e
    else {
        panic!("{e:?}")
    };
    assert_eq!(host, "localhost");
    answers.accept_fingerprints.push(fingerprint);

    let mut r = request(&id, answers);
    r.record = true;
    let sink = Arc::new(Collector::default());
    let s = lab
        .app
        .sessions
        .open(r, sink.clone())
        .await
        .unwrap()
        .session_id;
    lab.type_in(&s, "echo [$KT_X] ${SSH_CONNECTION%% *}\r")
        .await;
    sink.wait_for("[valor] ").await;
    lab.app.sessions.close(&s).await.unwrap();
    let log = lab.app.logs.recording(&s.0).unwrap();
    assert!(String::from_utf8_lossy(&log).contains("[valor] "));
}

#[tokio::test(flavor = "multi_thread")]
async fn arquivos_nos_dois_sentidos() {
    let Some(lab) = Lab::new() else { return };
    let id = lab.ready_host().await;
    // Sem terminal, só arquivos.
    let mut r = request(&id, ConnectAnswers::default());
    r.shell = false;
    let sink = Arc::new(Collector::default());
    let s = lab.app.sessions.open(r, sink).await.unwrap().session_id;
    let fs = lab.app.sessions.endpoint(Some(&s)).await.unwrap().fs;
    let home = fs.home_dir().await.unwrap();

    let src = lab.dir.join("envio");
    std::fs::create_dir_all(src.join("sub")).unwrap();
    let big: Vec<u8> = (0..3_000_000u32).map(|i| (i * 7 % 251) as u8).collect();
    std::fs::write(src.join("sub/grande.bin"), &big).unwrap();
    std::fs::write(src.join("script.sh"), "#!/bin/sh\n").unwrap();
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let mode = std::fs::Permissions::from_mode(0o750);
        std::fs::set_permissions(src.join("script.sh"), mode).unwrap();
    }
    let paths = [src.to_string_lossy().into_owned()];
    let remote = format!("{home}/envio");
    let _ = remove_tree(&*fs, &remote).await;
    let up = lab
        .app
        .transfers
        .copy("1", None, &paths, Some(&s), &home, &Quiet)
        .await
        .unwrap();
    assert_eq!(up.files, 2);
    let sent = fs.stat(&format!("{remote}/script.sh")).await.unwrap();
    assert_eq!(sent.permissions.unwrap() & 0o777, 0o750);

    fs.rename(
        &format!("{remote}/script.sh"),
        &format!("{remote}/novo nome.sh"),
    )
    .await
    .unwrap();
    let back = lab.dir.join("volta");
    std::fs::create_dir_all(&back).unwrap();
    let dest = back.to_string_lossy().into_owned();
    let from = [remote.clone()];
    lab.app
        .transfers
        .copy("2", Some(&s), &from, None, &dest, &Quiet)
        .await
        .unwrap();
    assert_eq!(
        std::fs::read(back.join("envio/sub/grande.bin")).unwrap(),
        big
    );
    assert!(back.join("envio/novo nome.sh").exists());

    remove_tree(&*fs, &remote).await.unwrap();
    assert!(fs.stat(&remote).await.is_err());
}

#[tokio::test(flavor = "multi_thread")]
async fn tuneis_local_dinamico_e_remoto() {
    let Some(lab) = Lab::new() else { return };
    let id = lab.ready_host().await;
    let answers = ConnectAnswers::default();
    let tunnels = &lab.app.tunnels;

    // Local: a porta daqui chega no sshd de dentro do servidor.
    let port = free_port();
    let t = lab.tunnel(&id, TunnelKind::Local, port, ("127.0.0.1", 22));
    let local = tunnels.save(t).await.unwrap();
    tunnels.start(&local.id, &answers).await.unwrap();
    let mut c = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    let mut banner = [0u8; 8];
    c.read_exact(&mut banner).await.unwrap();
    assert_eq!(&banner, b"SSH-2.0-");
    assert_eq!(tunnels.statuses()[0].connections, 1);

    // Dinâmico: o mesmo destino, pedido por SOCKS5.
    let port = free_port();
    let t = lab.tunnel(&id, TunnelKind::Dynamic, port, ("", 0));
    let dynamic = tunnels.save(t).await.unwrap();
    tunnels.start(&dynamic.id, &answers).await.unwrap();
    let mut c = tokio::net::TcpStream::connect(("127.0.0.1", port))
        .await
        .unwrap();
    c.write_all(&[5, 1, 0, 5, 1, 0, 1, 127, 0, 0, 1, 0, 22])
        .await
        .unwrap();
    let mut reply = [0u8; 2 + 10 + 8];
    c.read_exact(&mut reply).await.unwrap();
    assert_eq!(&reply[12..], b"SSH-2.0-");

    // Remoto: uma porta do servidor chega num serviço daqui.
    let service = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let here = service.local_addr().unwrap().port();
    let there = free_port();
    let t = lab.tunnel(&id, TunnelKind::Remote, there, ("127.0.0.1", here));
    let remote = tunnels.save(t).await.unwrap();
    tunnels.start(&remote.id, &answers).await.unwrap();
    tokio::spawn(async move {
        let (mut s, _) = service.accept().await.unwrap();
        s.write_all(b"daqui").await.unwrap();
    });
    let host = lab.app.hosts.resolved(&id).unwrap();
    let conn = lab
        .app
        .connections
        .connect(&host, &answers)
        .await
        .unwrap()
        .connection;
    let out = conn
        .exec(&format!("bash -c 'cat < /dev/tcp/127.0.0.1/{there}'"))
        .await
        .unwrap();
    assert_eq!(out.stdout, "daqui", "{}", out.stderr);

    tunnels.stop(&local.id).await;
    assert_eq!(tunnels.statuses().len(), 2);
}

#[tokio::test(flavor = "multi_thread")]
async fn backup_leva_tudo_para_outra_instalacao() {
    let Some(lab) = Lab::new() else { return };
    let id = lab.ready_host().await;
    let key = lab
        .app
        .keychain
        .generate("k".into(), KeyKind::Ed25519, None, false)
        .unwrap();
    assert!(lab
        .app
        .backup
        .export("curta", serde_json::Value::Null)
        .is_err());
    let sealed = lab
        .app
        .backup
        .export("senha-do-backup", serde_json::json!({"a": 1}))
        .unwrap();
    assert!(!sealed.contains(&lab.env.password));

    let other = Lab::new().unwrap();
    let restored = other
        .app
        .backup
        .restore("senha-do-backup", &sealed)
        .unwrap();
    assert_eq!((restored.hosts, restored.keys), (1, 1));
    assert_eq!(restored.settings["a"], 1);
    assert!(other.app.keychain.private_pem(&key.id).is_ok());
    let saved = other.secrets.get(&secret_key::host(&id.0)).unwrap();
    assert_eq!(saved.as_deref(), Some(lab.env.password.as_str()));
    // Conecta sem perguntar nada: senha e known_hosts vieram junto.
    other
        .try_open(&id, &ConnectAnswers::default())
        .await
        .unwrap();
}

/// Não depende de servidor: roda sempre.
#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn terminal_local() {
    let dir = std::env::temp_dir().join(format!("kestrel-it-{}", uuid::Uuid::new_v4()));
    let prompter = Arc::new(Answering {
        password: String::new(),
        asked: Mutex::default(),
    });
    let app = AppState::build(&dir, Arc::new(MemorySecretStore::default()), prompter).unwrap();
    let mut r = request(&HostId::new(), ConnectAnswers::default());
    r.target = SessionTarget::Local;
    r.command = Some("echo lo\"\"cal; exit 3".into());
    let sink = Arc::new(Collector::default());
    app.sessions.open(r, sink.clone()).await.unwrap();
    sink.wait_for("local").await;
    assert_eq!(sink.wait_end().await.exit_status, Some(3));
    let _ = std::fs::remove_dir_all(dir);
}

/// Um ssh-agent só deste teste, com uma chave nova dentro.
#[cfg(unix)]
struct Agent(std::process::Child);
#[cfg(unix)]
impl Drop for Agent {
    fn drop(&mut self) {
        let _ = self.0.kill();
        let _ = self.0.wait();
    }
}
#[cfg(unix)]
impl Agent {
    /// Devolve o agente e a chave pública que ele guarda.
    async fn start(dir: &std::path::Path) -> (Self, String) {
        use std::process::{Command, Stdio};
        std::fs::create_dir_all(dir).unwrap();
        let (sock, key) = (dir.join("agente"), dir.join("chave"));
        let agent = Command::new("ssh-agent")
            .args(["-D", "-a"])
            .arg(&sock)
            .stdout(Stdio::null())
            .spawn()
            .unwrap();
        let agent = Self(agent);
        until(|| sock.exists(), || "o ssh-agent não subiu".into()).await;
        // Nenhum outro teste usa o agente.
        std::env::set_var("SSH_AUTH_SOCK", &sock);
        let run = |c: &mut Command| {
            assert!(c
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .status()
                .unwrap()
                .success())
        };
        run(Command::new("ssh-keygen")
            .args(["-q", "-t", "ed25519", "-N", "", "-C", "do-agente", "-f"])
            .arg(&key));
        run(Command::new("ssh-add").arg(&key));
        let public = std::fs::read_to_string(key.with_extension("pub")).unwrap();
        (agent, public.trim().to_string())
    }
}

#[cfg(unix)]
#[tokio::test(flavor = "multi_thread")]
async fn agente_autentica_e_e_encaminhado() {
    let Some(lab) = Lab::new() else { return };
    let (_agent, public) = Agent::start(&lab.dir).await;
    let by_password = lab.ready_host().await;
    let host = lab.app.hosts.resolved(&by_password).unwrap();
    let conn = lab
        .app
        .connections
        .connect(&host, &ConnectAnswers::default())
        .await
        .unwrap()
        .connection;
    let install = format!("mkdir -p ~/.ssh && echo '{public}' >> ~/.ssh/authorized_keys");
    conn.exec(&install).await.unwrap();

    let mut d = lab.draft(AuthMethod::Agent);
    d.options.agent_forwarding = true;
    let id = lab.add(d, None);
    let (s, out) = lab.open(&id).await;
    // A chave listada lá dentro é a do agente daqui.
    lab.type_in(&s, "ssh-add -L | sed 's/.* /tem:/'\r").await;
    out.wait_for("tem:do-agente").await;
    lab.app.sessions.close(&s).await.unwrap();

    // Sem pedir, o servidor não enxerga o agente.
    let id = lab.add(lab.draft(AuthMethod::Agent), None);
    let (s, out) = lab.open(&id).await;
    lab.type_in(&s, "echo agente=${SSH_AUTH_SOCK:-nada}\r")
        .await;
    out.wait_for("agente=nada").await;
}

#[tokio::test(flavor = "multi_thread")]
async fn proxy_socks_e_http() {
    let Some(lab) = Lab::new() else { return };
    let gateway = lab.ready_host().await;

    // SOCKS5: o proxy é um túnel dinâmico do próprio app.
    let port = free_port();
    let t = lab.tunnel(&gateway, TunnelKind::Dynamic, port, ("", 0));
    let t = lab.app.tunnels.save(t).await.unwrap();
    lab.app
        .tunnels
        .start(&t.id, &ConnectAnswers::default())
        .await
        .unwrap();
    let through = |kind, port| {
        let mut d = lab.draft(AuthMethod::Password);
        (d.hostname, d.port) = ("localhost".into(), 22);
        d.options.proxy = Some(Proxy {
            kind,
            host: "127.0.0.1".into(),
            port,
            username: None,
        });
        lab.add(d, Some(&lab.env.password))
    };
    let (s, out) = lab.open(&through(ProxyKind::Socks5, port)).await;
    lab.type_in(&s, "echo porta=${SSH_CONNECTION##* }\r").await;
    // 22 é a porta vista de dentro: a conexão passou mesmo pelo proxy.
    out.wait_for("porta=22").await;

    // HTTP CONNECT: um proxy mínimo que confere o pedido.
    let proxy = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = proxy.local_addr().unwrap().port();
    let server = (lab.env.host.clone(), lab.env.port);
    tokio::spawn(async move {
        while let Ok((mut c, _)) = proxy.accept().await {
            let mut head = Vec::new();
            while !head.ends_with(b"\r\n\r\n") {
                head.push(c.read_u8().await.unwrap());
            }
            assert!(head.starts_with(b"CONNECT localhost:22 HTTP/1.1\r\n"));
            let mut s = tokio::net::TcpStream::connect(server.clone())
                .await
                .unwrap();
            c.write_all(b"HTTP/1.1 200 OK\r\n\r\n").await.unwrap();
            tokio::spawn(async move { tokio::io::copy_bidirectional(&mut c, &mut s).await });
        }
    });
    let (s, out) = lab.open(&through(ProxyKind::Http, port)).await;
    lab.type_in(&s, "echo pelo-$((1+1))\r").await;
    out.wait_for("pelo-2").await;
}

/// Não precisa de servidor SSH: o servidor Telnet é deste teste.
#[tokio::test(flavor = "multi_thread")]
async fn telnet() {
    let Some(lab) = Lab::new() else { return };
    let server = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let mut d = lab.draft(AuthMethod::Password);
    d.port = server.local_addr().unwrap().port();
    d.options.protocol = Protocol::Telnet;
    let seen = tokio::spawn(async move {
        let (mut c, _) = server.accept().await.unwrap();
        c.write_all(b"\xff\xfd\x1flogin: ").await.unwrap(); // IAC DO NAWS
        let mut got = Vec::new();
        while !got.ends_with(b"ana\r\n") && !got.ends_with(b"ana\r\0") {
            got.push(c.read_u8().await.unwrap());
        }
        got
    });
    let id = lab.add(d, None);
    let (s, out) = lab.open(&id).await;
    out.wait_for("login: ").await;
    lab.type_in(&s, "ana\r").await;
    let got = seen.await.unwrap();
    // Anunciou o tamanho da janela: 100 x 30.
    assert!(
        got.windows(9)
            .any(|w| w == [255, 250, 31, 0, 100, 0, 30, 255, 240]),
        "{got:?}"
    );
    assert!(
        !out.text().contains('\u{fffd}'),
        "a negociação vazou para a tela"
    );
    out.wait_end().await;
}
