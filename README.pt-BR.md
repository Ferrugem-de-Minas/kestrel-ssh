# Kestrel

[English](README.md) | **Português**

Cliente SSH de desktop feito com **Tauri 2**, **Rust** e **React**. Guarda seus servidores, abre vários terminais lado a lado, copia arquivos, mantém túneis e guarda senhas e chaves só no cofre do sistema operacional.

> **Leve na memória: o Kestrel usa cerca de 42 MB de RAM.**
> Sem Electron e sem Chromium embutido: a janela usa o WebKit que o Linux já tem, e o resto roda em Rust.
> Medido no Ubuntu 24.04 depois de um dia aberto, somando todos os processos do app (PSS).

A interface segue o idioma do sistema: português ou inglês.

![Hosts](docs/inicio.png)

## O que ele faz

**Conectar**

- **SSH, Mosh, Telnet, serial e terminal local.** O Mosh usa o programa `mosh` instalado no computador e faz o login pelo `ssh` do sistema.
- **Conexão rápida**: digite `usuario@servidor:porta` na busca ou na paleta (`Ctrl K`).
- **Autenticação** por senha, chave, certificado, ssh-agent, teclado interativo (código de dois fatores) ou identidade compartilhada entre hosts.
- **Saltos** por um ou mais servidores, **proxy** SOCKS5 e HTTP CONNECT, encaminhamento do ssh-agent, variáveis de ambiente e snippet ao conectar.
- **Verificação da chave do servidor**: pede confirmação na primeira vez e bloqueia se ela mudar.

**Organizar**

- **Grupos e subgrupos** que emprestam usuário, autenticação, saltos, tema e variáveis aos hosts; etiquetas, favoritos, cores, notas.
- **Conectar em todos** os hosts de um grupo de uma vez.
- **Importar** de `~/.ssh/config`, CSV, PuTTY e MobaXterm.
- **Chaveiro**: gerar (Ed25519, ECDSA, RSA), importar (OpenSSH, PEM, PuTTY), instalar num host e exportar chaves.
- **Backup cifrado** com tudo dentro, para levar a outro computador.
- **Cofres de equipe sem servidor**: compartilhe um grupo de hosts, com as senhas e chaves se quiser, por um repositório Git privado ou uma pasta em comum.

**Trabalhar**

- **Painéis** em grade, colunas, linhas ou um por vez; **digitar em todos** ao mesmo tempo; **workspaces** que reabrem o conjunto.
- **Sugestões** enquanto você digita (histórico, snippets e comandos comuns), inclusive a senha guardada quando o servidor a pede. Nada sai do computador.
- **Snippets** com pacotes e variáveis (`{{nome:padrão}}`), no terminal atual ou em vários hosts.
- **Arquivos** em dois lados (computador e servidor, ou dois servidores): arrastar, pastas inteiras, progresso, cancelar, permissões e edição de texto.
- **Túneis** locais, remotos e SOCKS.
- **Histórico** de conexões e gravação opcional da saída dos terminais.
- Busca no terminal, 12 temas, app claro ou escuro, atalhos de teclado (lista em Ajustes).

| Terminal com painéis e sugestões | Arquivos |
| --- | --- |
| ![Terminal](docs/terminal.png) | ![Arquivos](docs/arquivos.png) |

![Túneis](docs/tuneis.png)

## Uso pelo terminal (MCP)

Enquanto está aberto, o Kestrel atende pedidos do [Claude Code](https://claude.com/claude-code) do terminal. Cadastre uma vez:

```bash
claude mcp add --scope user kestrel -- kestrel mcp
```

No AppImage, troque o segundo `kestrel` pelo caminho do arquivo; o botão **Claude** mostra o comando pronto. Depois é
só pedir: "veja quais hosts de produção estão com pouco disco e abra um terminal no pior".

- Com o app fechado, as ferramentas avisam que é preciso abrir.
- Cobre o app inteiro: hosts, grupos, chaves, identidades, snippets, workspaces, terminais, arquivos remotos,
  túneis, hosts conhecidos, logs, backup e preferências.
- **Espera a sua confirmação na janela do Kestrel:** rodar comandos, digitar num terminal, mudar ou apagar
  arquivos remotos, ligar e desligar túneis e excluir. Ela mostra o comando exato e o host.
- **Autorizar um programa seu:** outro programa pode pedir para iniciar um túnel sem confirmar cada vez. Você confirma uma vez,
  para aquele túnel como está, e retira quando quiser no botão **Claude**.
- **Senhas são digitadas na janela do app**, nunca na conversa.
- O botão **Claude** mostra o que foi feito, com **Desfazer** para o pedido inteiro. O que você mudou depois fica
  como você deixou. O histórico some quando o app fecha.
- O Claude recebe o que pedir. Senhas, tokens e chaves viram `‹hidden›` antes, pelo nome do campo ou pelo formato
  do valor; um segredo num lugar comum, como um log ou um arquivo, pode passar.
- A comunicação passa por um soquete local (`$XDG_RUNTIME_DIR/kestrel.sock`) que só o seu usuário acessa. Não abre
  porta de rede.

Os nomes das ferramentas e as respostas para o Claude são sempre em inglês. O código está em `src-tauri/src/mcp.rs` e `src/mcp/`; as ferramentas estão descritas em `tools.json`.

## Stack e por quê

| Parte | Escolha | Motivo |
| --- | --- | --- |
| Shell do app | Tauri 2 | Binário pequeno, usa o WebView do sistema, permissões por *capabilities*. |
| SSH | [`russh`](https://crates.io/crates/russh) 0.66 | Cliente SSH assíncrono em Rust puro (sem libssh2/OpenSSL em C), mantido ativamente, roda sobre o Tokio que o Tauri já usa. |
| SFTP | [`russh-sftp`](https://crates.io/crates/russh-sftp) | Fala SFTP sobre um canal do próprio russh, então reaproveita a conexão da aba. |
| Terminal local e serial | `portable-pty` e `serial2` | Cobrem os três sistemas sem código próprio por plataforma. |
| Backup e cofres de equipe | `argon2` + `aes-gcm` | Chave derivada da senha, conteúdo cifrado e autenticado. |
| Segredos | [`keyring`](https://crates.io/crates/keyring) 4 | Uma API para os cofres nativos dos três sistemas. |
| Terminal | xterm.js 6 + addons fit, search e web-links | O mesmo motor de terminal do VS Code. |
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
| `application/` | Casos de uso: `HostService` (CRUD; o segredo vai para o cofre e é apagado junto com o host), `ConnectionService` (resolve grupo, saltos e credenciais e conecta), `SessionService` (sessões vivas), `TransferService`, `TunnelService`, `KeychainService`, `LogService`, `BackupService`, `TeamService` (cofres de equipe) e os importadores em `import/`. Em `ports.rs` ficam os traits que a infraestrutura implementa. | `domain` |
| `infrastructure/` | Adaptadores: `ssh/` (russh: conexão, saltos, proxy, agente, túneis, shell e SFTP), `terminal/` (local, serial, Telnet), `vault_cipher.rs` (backup e cofres de equipe), `team_files.rs` (a pasta ou o repositório Git de um cofre), `secrets/` (keyring), `persistence/` (coleções JSON com escrita atômica), `known_hosts_file.rs` (formato OpenSSH). | `domain`, `application::ports` |
| `commands/` | Comandos `#[tauri::command]` finos: convertem tipos e erros, sem regra de negócio. `sessions.rs` implementa o port `SessionSink` com um `tauri::ipc::Channel`. | `application` |
| `state.rs` | Raiz de composição: único lugar que conhece as implementações concretas e as injeta nos serviços. | tudo |

Trocar JSON por SQLite, ou o keyring por outro cofre, é escrever uma nova implementação do trait e mudar uma linha em `state.rs`.

### Frontend: `src`

| Pasta | Papel |
| --- | --- |
| `api/` | Camada que fala com o backend. `gateway.ts` é o único arquivo que chama `invoke` e transforma qualquer falha em `AppError` tipado. `types.ts` espelha os tipos do Rust. |
| `state/` | Stores Zustand: hosts e grupos, chaveiro, abas e painéis (só metadados), arquivos, transferências, preferências e uma fila de diálogos que devolve `Promise`. |
| `services/` | Casos de uso da interface. `connectFlow.ts` conduz a conexão (pede senha, mostra a chave do servidor, tenta de novo). `TerminalSession` é dono do xterm e da sessão, fora do React. |
| `features/` | Uma pasta por tela, mais `shell/` (barra, navegação, paleta) e `editors/` (formulários da gaveta). |
| `components/` | Peças reutilizáveis: `Modal`, `DialogHost`, menus, campos, ícones. |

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

- Nenhuma senha, passphrase ou chave do chaveiro em disco: só no cofre do sistema, com o serviço `dev.kestrel.ssh`. As exceções são o backup e os cofres de equipe, cifrados com a senha que você escolher.
- A gravação de terminais vem desligada: a saída fica em disco sem cifra e pode conter segredos.
- Encaminhar o ssh-agent deixa quem administra o servidor usar suas chaves enquanto você está conectado. Vem desligado.
- known_hosts próprio do app, no formato do OpenSSH, sem mexer no seu `~/.ssh/known_hosts`.
- CSP restrita em `tauri.conf.json` e *capability* mínima (`core:default`, os diálogos de arquivo e abrir links no navegador).
- Apagar um host apaga também o segredo dele no cofre.

## Onde ficam os dados

Na pasta de dados do app (`dev.kestrel.ssh`):

- Linux: `~/.local/share/dev.kestrel.ssh/`
- macOS: `~/Library/Application Support/dev.kestrel.ssh/`
- Windows: `%APPDATA%\dev.kestrel.ssh\`

Arquivos: `hosts.json`, `groups.json`, `keys.json`, `identities.json`, `tunnels.json`, `snippets.json`, `workspaces.json`, `history.json`, `known_hosts` e as gravações, se você as ligar.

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
cargo test          # testes de domínio, aplicação e infraestrutura
cargo clippy --all-targets
```

Há também um teste de ponta a ponta contra um servidor OpenSSH de verdade (`src-tauri/tests/ssh_integration.rs`). Ele cobre senha, chaves, identidades, ssh-agent, modo interativo, saltos, proxies, túneis, arquivos nos dois sentidos, Telnet, gravação, backup e bloqueio de chave trocada. Sem as variáveis abaixo ele é pulado:

```bash
KESTREL_IT_HOST=127.0.0.1 KESTREL_IT_PORT=2222 \
KESTREL_IT_USER=usuario KESTREL_IT_PASSWORD='senha' \
KESTREL_IT_KEY=/caminho/da/chave KESTREL_IT_KEY_PASSPHRASE='passphrase' \
KESTREL_IT_INTERACTIVE_PORT=2223 \
cargo test --test ssh_integration -- --nocapture
```

`KESTREL_IT_INTERACTIVE_PORT` é opcional: uma porta do sshd que só aceita o modo interativo.

## Cofres de equipe

Em **Ajustes → Cofres de equipe**, escolha um grupo, uma senha e onde o cofre fica: um repositório Git privado (o Kestrel usa o login do Git do seu computador) ou uma pasta que todos enxergam, como uma pasta de rede, Syncthing ou Nextcloud. As outras pessoas usam **Entrar num cofre** e digitam a mesma senha.

- Tudo é cifrado antes de sair do seu computador, um arquivo por item. Quem guarda os arquivos vê quantos itens há e quando mudaram, mas não os nomes dos hosts nem o conteúdo.
- Os cofres sincronizam ao abrir o app, a cada cinco minutos e em **Sincronizar**. Se o mesmo item mudou nos dois lados, nada é sobrescrito: você escolhe qual fica.
- Uma pasta vazia ou fora do ar nunca apaga seus hosts, e uma sincronização que excluiria muitos deles pergunta antes.
- Sem **Compartilhar também senhas e chaves privadas**, cada pessoa usa o próprio login.
- Todos que têm a senha podem ler e mudar tudo no cofre. Quando alguém sair da equipe, use **Trocar senha** e troque também as senhas e chaves nos servidores: a pessoa já as tinha.

## O que ainda não tem

- Sessões de terminal compartilhadas e permissões diferentes para cada pessoa num cofre de equipe: dependem de um servidor.
- Chaves em hardware (FIDO2) e biometria.
- Importar do SecureCRT e de provedores de nuvem.
- Linhas com hash (`|1|`) e certificados de host no known_hosts (hoje são ignorados).

## Licença

MIT (veja [LICENSE](LICENSE)).
