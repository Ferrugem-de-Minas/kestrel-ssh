use serde::{Deserialize, Serialize};
use uuid::Uuid;

use super::{AppError, AppResult};

/// Identificador estável de um host salvo.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(transparent)]
pub struct HostId(pub String);

impl HostId {
    pub fn new() -> Self {
        Self(Uuid::new_v4().to_string())
    }
}

impl Default for HostId {
    fn default() -> Self {
        Self::new()
    }
}

impl std::fmt::Display for HostId {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str(&self.0)
    }
}

/// Como o usuário se autentica no host.
/// O segredo (senha ou passphrase da chave) NUNCA fica aqui:
/// ele mora no keychain do sistema, indexado pelo `HostId`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AuthMethod {
    Password,
    /// Arquivo de chave no disco do usuário.
    #[serde(rename_all = "camelCase")]
    PrivateKey {
        key_path: String,
    },
    /// Chave guardada no chaveiro do app.
    #[serde(rename_all = "camelCase")]
    StoredKey {
        key_id: String,
    },
    /// Usuário + credencial reutilizáveis entre hosts.
    #[serde(rename_all = "camelCase")]
    Identity {
        identity_id: String,
    },
    /// Chaves oferecidas pelo ssh-agent local.
    Agent,
    /// O servidor pergunta e o usuário responde (2FA, OTP, senha avulsa).
    Interactive,
    /// Usa a autenticação definida no grupo.
    Inherit,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Protocol {
    #[default]
    Ssh,
    /// Usa o binário `mosh` instalado no computador.
    Mosh,
    Telnet,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum ProxyKind {
    Socks5,
    Http,
}

/// Proxy usado na primeira conexão TCP. A senha fica no cofre.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proxy {
    pub kind: ProxyKind,
    pub host: String,
    pub port: u16,
    #[serde(default)]
    pub username: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct EnvVar {
    pub name: String,
    pub value: String,
}

/// Opções avançadas. Todas têm valor padrão, para ler arquivos de versões antigas.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct HostOptions {
    pub protocol: Protocol,
    pub tags: Vec<String>,
    /// Servidores intermediários, na ordem em que são atravessados.
    pub jump_host_ids: Vec<HostId>,
    pub proxy: Option<Proxy>,
    pub agent_forwarding: bool,
    pub startup_snippet_id: Option<String>,
    pub env: Vec<EnvVar>,
    /// Tema do terminal só deste host.
    pub theme: Option<String>,
    pub color: Option<String>,
    pub notes: Option<String>,
    pub favorite: bool,
}

fn non_empty(v: Option<String>) -> Option<String> {
    v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty())
}

impl HostOptions {
    fn validated(mut self) -> AppResult<Self> {
        let mut tags: Vec<String> = Vec::new();
        for t in self.tags {
            let t = t.trim().to_string();
            if !t.is_empty() && !tags.iter().any(|x| x.eq_ignore_ascii_case(&t)) {
                tags.push(t);
            }
        }
        self.tags = tags;
        self.theme = non_empty(self.theme);
        self.color = non_empty(self.color);
        self.notes = non_empty(self.notes);
        self.startup_snippet_id = non_empty(self.startup_snippet_id);
        self.env.retain(|e| !e.name.trim().is_empty());
        for e in &mut self.env {
            e.name = e.name.trim().to_string();
            if e.name.contains(['=', ' ']) {
                return Err(AppError::validation(crate::trf!(
                    "Nome de variável inválido: {}",
                    "Invalid variable name: {}",
                    e.name
                )));
            }
        }
        if let Some(p) = &mut self.proxy {
            p.host = p.host.trim().to_string();
            p.username = non_empty(p.username.take());
            if p.host.is_empty() || p.port == 0 {
                return Err(AppError::validation(crate::i18n::tr(
                    "Informe o endereço e a porta do proxy",
                    "Enter the proxy address and port",
                )));
            }
        }
        Ok(self)
    }
}

/// Grupo de hosts. O id é o caminho (`Produção/Web`), então subgrupos são prefixos.
/// Os campos preenchidos valem para os hosts que não definem o seu.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Group {
    pub path: String,
    pub username: Option<String>,
    pub auth: Option<AuthMethod>,
    pub jump_host_ids: Vec<HostId>,
    pub startup_snippet_id: Option<String>,
    pub theme: Option<String>,
    pub env: Vec<EnvVar>,
}

/// Limpa um caminho de grupo: `" Prod / Web/"` vira `Prod/Web`.
pub fn normalize_group(path: &str) -> Option<String> {
    let parts: Vec<&str> = path
        .split('/')
        .map(str::trim)
        .filter(|p| !p.is_empty())
        .collect();
    (!parts.is_empty()).then(|| parts.join("/"))
}

/// Verdadeiro se `path` é o próprio grupo ou um subgrupo dele.
pub fn in_group(path: &str, group: &str) -> bool {
    path == group
        || path
            .strip_prefix(group)
            .is_some_and(|rest| rest.starts_with('/'))
}

impl Host {
    /// Preenche o que o host deixou em branco com o grupo mais próximo que define o valor.
    pub fn with_group_defaults(mut self, groups: &[Group]) -> Self {
        let Some(path) = self.group.clone() else {
            return self;
        };
        let mut chain: Vec<&Group> = groups.iter().filter(|g| in_group(&path, &g.path)).collect();
        chain.sort_by_key(|g| std::cmp::Reverse(g.path.len()));
        for g in chain {
            if self.username.is_empty() {
                self.username = g.username.clone().unwrap_or_default();
            }
            if self.auth == AuthMethod::Inherit {
                if let Some(a) = &g.auth {
                    self.auth = a.clone();
                }
            }
            let o = &mut self.options;
            if o.jump_host_ids.is_empty() {
                o.jump_host_ids = g.jump_host_ids.clone();
            }
            if o.startup_snippet_id.is_none() {
                o.startup_snippet_id = g.startup_snippet_id.clone();
            }
            if o.theme.is_none() {
                o.theme = g.theme.clone();
            }
            for e in &g.env {
                if !o.env.iter().any(|x| x.name == e.name) {
                    o.env.push(e.clone());
                }
            }
        }
        // O próprio host nunca é um salto para ele mesmo.
        let id = self.id.clone();
        self.options.jump_host_ids.retain(|j| *j != id);
        self
    }
}

/// Um servidor salvo pelo usuário.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Host {
    pub id: HostId,
    pub label: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthMethod,
    /// Nome do grupo (ex.: "Produção"). `None` = sem grupo.
    pub group: Option<String>,
    /// Indica se existe um segredo guardado no keychain para este host.
    pub has_saved_secret: bool,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub last_connected_at: Option<i64>,
    /// Sistema detectado na última conexão (`ubuntu`, `debian`, `darwin`…).
    #[serde(default)]
    pub os: Option<String>,
    #[serde(flatten)]
    pub options: HostOptions,
}

/// Dados que o usuário preenche no formulário (sem id nem datas).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostDraft {
    pub label: String,
    pub hostname: String,
    pub port: u16,
    pub username: String,
    pub auth: AuthMethod,
    pub group: Option<String>,
    #[serde(flatten)]
    pub options: HostOptions,
}

impl HostDraft {
    /// Regras de validação de um host. Normaliza espaços e grupos vazios.
    pub fn validated(mut self) -> AppResult<Self> {
        self.label = self.label.trim().to_string();
        self.hostname = self.hostname.trim().to_string();
        self.username = self.username.trim().to_string();
        self.group = self.group.as_deref().and_then(normalize_group);
        self.options = self.options.validated()?;

        if self.hostname.is_empty() {
            return Err(AppError::validation(crate::i18n::tr(
                "Informe o endereço do host",
                "Enter the host address",
            )));
        }
        if self.hostname.chars().any(char::is_whitespace) {
            return Err(AppError::validation(crate::i18n::tr(
                "O endereço não pode ter espaços",
                "The address can't contain spaces",
            )));
        }
        // Um `-` na frente viraria opção do `ssh` ao abrir pelo mosh.
        if self.hostname.starts_with('-') || self.username.starts_with('-') {
            return Err(AppError::validation(crate::i18n::tr(
                "Endereço ou usuário inválido",
                "Invalid address or username",
            )));
        }
        // Usuário vazio é aceito quando vem do grupo, da identidade ou não existe (Telnet).
        let username_elsewhere = self.group.is_some()
            || self.options.protocol == Protocol::Telnet
            || matches!(self.auth, AuthMethod::Identity { .. });
        if self.username.is_empty() && !username_elsewhere {
            return Err(AppError::validation(crate::i18n::tr(
                "Informe o usuário",
                "Enter the username",
            )));
        }
        if self.port == 0 {
            return Err(AppError::validation(crate::i18n::tr(
                "Porta inválida",
                "Invalid port",
            )));
        }
        if let AuthMethod::PrivateKey { key_path } = &mut self.auth {
            *key_path = key_path.trim().to_string();
            if key_path.is_empty() {
                return Err(AppError::validation(crate::i18n::tr(
                    "Informe o caminho da chave privada",
                    "Enter the path to the private key",
                )));
            }
        }
        if self.label.is_empty() {
            self.label = if self.username.is_empty() {
                self.hostname.clone()
            } else {
                format!("{}@{}", self.username, self.hostname)
            };
        }
        Ok(self)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn draft() -> HostDraft {
        HostDraft {
            label: "  ".into(),
            hostname: " example.com ".into(),
            port: 22,
            username: "root".into(),
            auth: AuthMethod::Password,
            group: Some("   ".into()),
            options: HostOptions::default(),
        }
    }

    #[test]
    fn normaliza_label_e_grupo() {
        let d = draft().validated().unwrap();
        assert_eq!(d.hostname, "example.com");
        assert_eq!(d.label, "root@example.com");
        assert_eq!(d.group, None);
    }

    #[test]
    fn rejeita_host_vazio_e_porta_zero() {
        let mut d = draft();
        d.hostname = "".into();
        assert!(d.validated().is_err());
        let mut d = draft();
        d.port = 0;
        assert!(d.validated().is_err());
    }

    #[test]
    fn exige_caminho_da_chave() {
        let mut d = draft();
        d.auth = AuthMethod::PrivateKey {
            key_path: " ".into(),
        };
        assert!(d.validated().is_err());
    }

    #[test]
    fn le_host_de_versao_antiga() {
        let h: Host = serde_json::from_str(
            r#"{"id":"1","label":"a","hostname":"h","port":22,"username":"u",
                "auth":{"type":"privateKey","keyPath":"~/k"},"group":null,
                "hasSavedSecret":false,"createdAt":1,"updatedAt":1}"#,
        )
        .unwrap();
        assert_eq!(h.options, HostOptions::default());
        assert_eq!(h.last_connected_at, None);
    }

    #[test]
    fn herda_do_grupo_mais_proximo() {
        let mut h: Host = serde_json::from_str(
            r#"{"id":"1","label":"a","hostname":"h","port":22,"username":"",
                "auth":{"type":"inherit"},"group":"Prod/Web",
                "hasSavedSecret":false,"createdAt":1,"updatedAt":1}"#,
        )
        .unwrap();
        h.options.env = vec![EnvVar {
            name: "A".into(),
            value: "host".into(),
        }];
        let env = |v: &str| {
            vec![EnvVar {
                name: "A".into(),
                value: v.into(),
            }]
        };
        let groups = [
            Group {
                path: "Prod".into(),
                username: Some("root".into()),
                auth: Some(AuthMethod::Agent),
                env: env("prod"),
                ..Default::default()
            },
            Group {
                path: "Prod/Web".into(),
                username: Some("deploy".into()),
                ..Default::default()
            },
            Group {
                path: "Prod/We".into(),
                username: Some("errado".into()),
                ..Default::default()
            },
        ];
        let r = h.with_group_defaults(&groups);
        assert_eq!(r.username, "deploy");
        assert_eq!(r.auth, AuthMethod::Agent);
        assert_eq!(r.options.env, env("host"));
    }
}
