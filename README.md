# Kestrel

Cliente SSH de desktop feito com **Tauri 2**, **Rust** e **React**. Guarda seus servidores, abre terminais em abas, navega arquivos por SFTP e guarda senhas só no cofre do sistema operacional.

![Tela inicial](docs/inicio.png)

## O que ele faz

- **Hosts salvos**: criar, editar, apagar, agrupar (ex.: "Produção") e buscar (`Ctrl/Cmd+K`).
- **Autenticação** por senha ou por chave privada (ed25519, RSA, ECDSA), com ou sem passphrase.
- **Terminal interativo** com xterm.js: várias abas, inclusive do mesmo host, reordenáveis por arrastar; o PTY remoto acompanha o redimensionamento da janela; copiar e colar com `Ctrl+Shift+C` / `Ctrl+Shift+V`.
- **Credenciais seguras**: senhas e passphrases vão para o Keychain (macOS), o Credential Manager (Windows) ou o Secret Service (Linux: GNOME Keyring, KWallet). O arquivo de hosts nunca contém segredo.
- **Verificação da chave do servidor** (known_hosts): na primeira conexão o app mostra a impressão digital SHA-256 e pede confirmação; se a chave mudar depois, a conexão é bloqueada.
- **SFTP** na mesma conexão da aba: navegar, enviar, baixar, criar pasta e apagar.
- **Snippets**: comandos guardados que você cola ou executa na aba ativa.
- **Reconectar** com um clique quando a sessão cai.

| Confirmar a chave do servidor | Terminal com SFTP |
| --- | --- |
| ![Confirmação da chave](docs/confiar-chave.png) | ![Terminal e SFTP](docs/terminal-sftp.png) |

![Abas e snippets](docs/abas-snippets.png)

## Stack e por quê

| Parte | Escolha | Motivo |
| --- | --- | --- |
| Shell do app | Tauri 2 | Binário pequeno, usa o WebView do sistema, permissões por *capabilities*. |
| SSH | [`russh`](https://crates.io/crates/russh) 0.66 | Cliente SSH assíncrono em Rust puro (sem libssh2/OpenSSL em C), mantido ativamente, roda sobre o Tokio que o Tauri já usa. |
| SFTP | [`russh-sftp`](https://crates.io/crates/russh-sftp) | Fala SFTP sobre um canal do próprio russh, então reaproveita a conexão da aba. |
| Segredos | [`keyring`](https://crates.io/crates/keyring) 4 | Uma API para os cofres nativos dos três sistemas. |
| Terminal | xterm.js 6 + addon-fit | O mesmo motor de terminal do VS Code. |
| UI | React 19 + TypeScript + Zustand | Estado simples e tipado, sem boilerplate. |
| Build web | Vite | Rápido e é o padrão do Tauri. |

## Arquitetura

O backend segue camadas no estilo *ports and adapters* (hexagonal). A regra é uma só: **as dependências apontam para dentro**. O domínio não conhece Tauri, rede, disco nem keychain.

```mermaid
flowchart LR
  subgraph Frontend["Frontend (React)"]
    UI["features/*\ncomponentes"] --> ST["state/*\nZustand"]
    UI --> SV["services/*\nfluxo de conexão,\nterminais"]
    SV --> API["api/*\núnico ponto que chama invoke"]
    ST --> API
  end

  API -- "IPC (invoke + Channel)" --> CMD

  subgraph Backend["Backend (Rust)"]
    CMD["commands/*\nadaptadores Tauri"] --> APP["application/*\ncasos de uso"]
    APP --> DOM["domain/*\nregras puras"]
    APP --> PORTS["application/ports.rs\ntraits"]
    INFRA["infrastructure/*\nrussh · keyring · JSON · known_hosts"] -. implementa .-> PORTS
    INFRA --> DOM
    STATE["state.rs\nraiz de composição"] --> INFRA
    STATE --> APP
  end
```

Versão em texto, para quem lê no terminal:

```
 UI (React) ──► state / services ──► api/gateway.ts ──IPC──► commands (Tauri)
                                                                  │
                                                                  ▼
                                              application (HostService, SessionService…)
                                                 │                       │ usa traits (ports)
                                                 ▼                       ▼
                                              domain  ◄────────  infrastructure
                                         (Host, AuthMethod,     (russh, keyring, JSON,
                                          known_host::verify)    arquivo known_hosts)
```

### Backend: `src-tauri/src`

| Pasta | Papel | Depende de |
| --- | --- | --- |
| `domain/` | Tipos e regras puras: `Host` e sua validação, `AuthMethod`, `AppError`, `known_host::verify` (decide *confiável / desconhecida / mudou*), ordenação de arquivos remotos. Tudo testável sem I/O. | nada |
| `application/` | Casos de uso: `HostService` (CRUD; o segredo vai para o cofre e é apagado junto com o host), `SessionService` (abre sessões, guarda as conexões vivas, SFTP), `SnippetService`, `KnownHostsService`. Em `ports.rs` ficam os traits que a infraestrutura implementa. | `domain` |
| `infrastructure/` | Adaptadores: `ssh/` (russh: handler que verifica a chave do servidor, shell com PTY, SFTP), `secrets/` (keyring), `persistence/` (coleções JSON com escrita atômica), `known_hosts_file.rs` (formato OpenSSH). | `domain`, `application::ports` |
| `commands/` | Comandos `#[tauri::command]` finos: convertem tipos e erros, sem regra de negócio. `sessions.rs` implementa o port `SessionSink` com um `tauri::ipc::Channel`. | `application` |
| `state.rs` | Raiz de composição: único lugar que conhece as implementações concretas e as injeta nos serviços. | tudo |

Trocar JSON por SQLite, ou o keyring por outro cofre, é escrever uma nova implementação do trait e mudar uma linha em `state.rs`.

### Frontend: `src`

| Pasta | Papel |
| --- | --- |
| `api/` | Camada que fala com o backend. `gateway.ts` é o único arquivo que chama `invoke` e transforma qualquer falha em `AppError` tipado. `types.ts` espelha os tipos do Rust. |
| `state/` | Stores Zustand: hosts, abas (só metadados), snippets, UI e uma fila de diálogos que devolve `Promise`. |
| `services/` | Casos de uso da interface. `connectFlow.ts` conduz a conexão (pede senha, mostra a chave do servidor, tenta de novo). `TerminalSession` é dono do xterm e da sessão, fora do React. |
| `features/` | Telas: hosts, terminal e abas, SFTP, snippets, servidores conhecidos. |
| `components/` | Peças reutilizáveis: `Modal`, `DialogHost`, ícones. |

### Como uma conexão acontece

```mermaid
sequenceDiagram
  participant UI as Aba (xterm)
  participant F as connectFlow.ts
  participant B as SessionService
  participant S as Servidor SSH
  UI->>F: clique no host
  F->>B: session_open(hostId, tamanho, Channel)
  B->>S: TCP + troca de chaves
  S-->>B: chave pública do servidor
  alt chave desconhecida
    B-->>F: erro hostKeyUnknown (fingerprint)
    F->>UI: diálogo "Servidor novo"
    F->>B: session_open(..., acceptFingerprint)
  end
  B->>S: autentica (senha do keychain ou chave)
  B->>S: abre canal, pede PTY xterm-256color e shell
  B-->>F: sessionId
  S-->>UI: bytes em base64 pelo Channel
  UI->>B: teclas (session_write) e resize (session_resize)
```

Detalhes que importam:

- Os bytes do servidor vão em **base64** por um `Channel` exclusivo da sessão. Assim um caractere UTF-8 dividido entre dois pacotes não se quebra, e não há eventos globais competindo.
- A impressão digital só é gravada no known_hosts se for **exatamente** a que o usuário aprovou. Se o servidor trocar a chave entre o diálogo e a nova tentativa, a conexão é recusada.
- Se guardar a senha no cofre falhar (por exemplo, Linux sem GNOME Keyring), a conexão continua e a interface mostra um aviso.
- Quando o shell termina (`exit`), a sessão é removida sozinha e a conexão é fechada.

## Segurança

- Nenhuma senha ou passphrase em disco: só no cofre do sistema, com o serviço `dev.kestrel.ssh`.
- known_hosts próprio do app, no formato do OpenSSH, sem mexer no seu `~/.ssh/known_hosts`.
- CSP restrita em `tauri.conf.json` e *capability* mínima (`core:default` e os diálogos de arquivo).
- Apagar um host apaga também o segredo dele no cofre.

## Onde ficam os dados

Na pasta de dados do app (`dev.kestrel.ssh`):

- Linux: `~/.local/share/dev.kestrel.ssh/`
- macOS: `~/Library/Application Support/dev.kestrel.ssh/`
- Windows: `%APPDATA%\dev.kestrel.ssh\`

Arquivos: `hosts.json`, `snippets.json` e `known_hosts`.

## Como rodar

### Pré-requisitos

- [Rust](https://rustup.rs) estável (1.80 ou mais novo) e Node.js 20 ou mais novo.
- Dependências do Tauri para o seu sistema: veja <https://tauri.app/start/prerequisites/>. No Ubuntu/Debian:

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev
```

No Linux, para guardar senhas você precisa de um Secret Service ativo (GNOME Keyring ou KWallet), o que já vem na maioria dos desktops.

### Desenvolvimento

```bash
npm install
npm run tauri dev
```

### Gerar o instalador

```bash
npm run tauri build
```

O instalador sai em `src-tauri/target/release/bundle/`. Para só o executável, sem empacotar: `npm run tauri build -- --no-bundle`.

### Versões e atualização automática

Cada push na `main` roda o workflow `.github/workflows/ci.yml`, que testa, compila, assina e
publica uma versão nova para Linux (`.AppImage` e `.deb`) em
[Releases](https://github.com/Ferrugem-de-Minas/kestrel-ssh/releases). Mudanças só em documentação não
geram versão.

O app instalado procura versão nova ao abrir e a cada 5 minutos, baixa em segundo plano e pergunta
antes de reiniciar. Prefira o **AppImage**: ele se atualiza sem pedir senha. O `.deb` pede a senha
do computador a cada atualização.

O número da versão é o `<maior>.<menor>` do `tauri.conf.json` mais o número da execução do workflow.

## Testes

```bash
cd src-tauri
cargo test          # 11 testes de domínio, aplicação e infraestrutura
cargo clippy --all-targets
```

Há também um teste de ponta a ponta contra um servidor OpenSSH de verdade (`src-tauri/tests/ssh_integration.rs`). Ele cobre: pedido de senha, aprovação da chave do servidor, terminal, redimensionamento do PTY, SFTP (enviar, listar, baixar, criar pasta, apagar), fim de sessão com código de saída, senha errada, chave com passphrase e bloqueio de chave trocada. Sem as variáveis abaixo ele é pulado:

```bash
KESTREL_IT_HOST=127.0.0.1 KESTREL_IT_PORT=2222 \
KESTREL_IT_USER=usuario KESTREL_IT_PASSWORD='senha' \
KESTREL_IT_KEY=/caminho/da/chave KESTREL_IT_KEY_PASSPHRASE='passphrase' \
cargo test --test ssh_integration -- --nocapture
```

## Próximos passos possíveis

- Autenticação pelo ssh-agent e encaminhamento de agente.
- Port forwarding (local e remoto) e jump hosts (ProxyJump).
- Importar hosts do `~/.ssh/config`.
- Linhas com hash (`|1|`) e certificados de host no known_hosts (hoje são ignorados).
- Barra de progresso nas transferências SFTP e envio de pastas inteiras.

## Licença

MIT (veja [LICENSE](LICENSE)).
