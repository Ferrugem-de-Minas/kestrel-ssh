# Kestrel

**English** | [Português](README.pt-BR.md)

A desktop SSH client built with **Tauri 2**, **Rust** and **React**. It stores your servers, opens several terminals side by side, copies files, keeps tunnels open, and stores passwords and keys only in the operating system's vault.

> **Light on memory: Kestrel uses about 42 MB of RAM.**
> No Electron and no bundled Chromium: the window uses the WebKit that Linux already has, and the rest runs in Rust.
> Measured on Ubuntu 24.04 after a day open, adding up every process of the app (PSS).

The interface follows the system language: Portuguese or English.

![Hosts](docs/en/hosts.png)

## What it does

**Connect**

- **SSH, Mosh, Telnet, serial and local terminal.** Mosh uses the `mosh` program installed on the computer and logs in through the system's `ssh`.
- **Quick connect**: type `user@server:port` in the search box or the palette (`Ctrl K`).
- **Authentication** by password, key, certificate, ssh-agent, keyboard-interactive (two-factor code) or an identity shared between hosts.
- **Jumps** through one or more servers, SOCKS5 and HTTP CONNECT **proxies**, ssh-agent forwarding, environment variables and a snippet on connect.
- **Server key verification**: asks for confirmation the first time and blocks the connection if the key changes.

**Organize**

- **Groups and subgroups** that pass user, authentication, jumps, theme and variables on to their hosts; tags, favorites, colors, notes.
- **Connect to all** hosts in a group at once.
- **Import** from `~/.ssh/config`, CSV, PuTTY and MobaXterm.
- **Keychain**: generate (Ed25519, ECDSA, RSA), import (OpenSSH, PEM, PuTTY), install on a host and export keys.
- **Encrypted backup** with everything in it, to move to another computer.
- **Team vaults without a server**: share a group of hosts, with their passwords and keys if you want, through a private Git repository or a shared folder.

**Work**

- **Panes** in a grid, columns, rows or one at a time; **type in all of them** at once; **workspaces** that reopen the whole set.
- **Suggestions** as you type (history, snippets and common commands), including the saved password when the server asks for it. Nothing leaves the computer.
- **Snippets** with packages and variables (`{{name:default}}`), in the current terminal or on several hosts.
- Two-sided **files** view (computer and server, or two servers): drag and drop, whole folders, progress, cancel, permissions and text editing.
- Local, remote and SOCKS **tunnels**.
- Connection **history** and optional recording of terminal output.
- Terminal search, 12 themes, light or dark app, keyboard shortcuts (listed in Settings).

| Terminal with panes and suggestions | Files |
| --- | --- |
| ![Terminal](docs/en/terminal.png) | ![Files](docs/en/files.png) |

![Tunnels](docs/en/tunnels.png)

## Using it from the terminal (MCP)

While it is open, Kestrel handles requests from [Claude Code](https://claude.com/claude-code) in the terminal. Register it once:

```bash
claude mcp add --scope user kestrel -- kestrel mcp
```

With the AppImage, replace the second `kestrel` with the path to the file; the **Claude** button shows the ready-made
command. Then just ask: "see which of the production hosts are low on disk and open a terminal on the worst one".

- When the app is closed, the tools say that it needs to be opened.
- It covers the whole app: hosts, groups, keys, identities, snippets, workspaces, terminals, remote files, tunnels,
  known hosts, logs, backup and preferences.
- **Waits for your confirmation in the Kestrel window:** running commands, typing in a terminal, changing or deleting
  remote files, starting and stopping tunnels, and deleting. It shows the exact command and the host.
- **Allow one of your programs:** another program can ask to start one tunnel without confirming each time. You confirm once,
  for that tunnel as it is, and take it back any time in the **Claude** button.
- **You type passwords in the app window**, never in the conversation.
- The **Claude** button shows what was done, with **Undo** for the whole request. What you changed afterwards stays
  as you left it. The history disappears when the app closes.
- Claude receives what it asks for. Passwords, tokens and keys are first replaced by `‹hidden›`, based on the field
  name or the format of the value; a secret in an ordinary place, such as a log or a file, may get through.
- Communication goes through a local socket (`$XDG_RUNTIME_DIR/kestrel.sock`) that only your user can access. It
  doesn't open a network port.

The tool names and their replies to Claude are always in English. The code is in `src-tauri/src/mcp.rs` and `src/mcp/`; the tools are described in `tools.json`.

## Stack and why

| Part | Choice | Reason |
| --- | --- | --- |
| App shell | Tauri 2 | Small binary, uses the system WebView, permissions through *capabilities*. |
| SSH | [`russh`](https://crates.io/crates/russh) 0.66 | Asynchronous SSH client in pure Rust (no libssh2/OpenSSL in C), actively maintained, runs on the Tokio runtime Tauri already uses. |
| SFTP | [`russh-sftp`](https://crates.io/crates/russh-sftp) | Speaks SFTP over a russh channel, so it reuses the tab's connection. |
| Local terminal and serial | `portable-pty` and `serial2` | Cover all three systems without custom code for each platform. |
| Backup and team vaults | `argon2` + `aes-gcm` | Key derived from the password, encrypted and authenticated content. |
| Secrets | [`keyring`](https://crates.io/crates/keyring) 4 | One API for the native vaults of all three systems. |
| Terminal | xterm.js 6 + fit, search and web-links addons | The same terminal engine as VS Code. |
| UI | React 19 + TypeScript + Zustand | Simple, typed state without boilerplate. |
| Web build | Vite | Fast, and the Tauri default. |

## Architecture

The backend is layered in the *ports and adapters* (hexagonal) style. There is a single rule: **dependencies point inward**. The domain knows nothing about Tauri, the network, the disk or the keychain.

```mermaid
flowchart LR
  subgraph Frontend["Frontend (React)"]
    UI["features/*\ncomponents"] --> ST["state/*\nZustand"]
    UI --> SV["services/*\nconnection flow,\nterminals"]
    SV --> API["api/*\nonly place that calls invoke"]
    ST --> API
  end

  API -- "IPC (invoke + Channel)" --> CMD

  subgraph Backend["Backend (Rust)"]
    CMD["commands/*\nTauri adapters"] --> APP["application/*\nuse cases"]
    APP --> DOM["domain/*\npure rules"]
    APP --> PORTS["application/ports.rs\ntraits"]
    INFRA["infrastructure/*\nrussh · keyring · JSON · known_hosts"] -. implements .-> PORTS
    INFRA --> DOM
    STATE["state.rs\ncomposition root"] --> INFRA
    STATE --> APP
  end
```

Text version, for reading in a terminal:

```
 UI (React) ──► state / services ──► api/gateway.ts ──IPC──► commands (Tauri)
                                                                  │
                                                                  ▼
                                              application (HostService, SessionService…)
                                                 │                       │ uses traits (ports)
                                                 ▼                       ▼
                                              domain  ◄────────  infrastructure
                                         (Host, AuthMethod,     (russh, keyring, JSON,
                                          known_host::verify)    known_hosts file)
```

### Backend: `src-tauri/src`

| Folder | Role | Depends on |
| --- | --- | --- |
| `domain/` | Pure types and rules: `Host` and its validation, `AuthMethod`, `AppError`, `known_host::verify` (decides *trusted / unknown / changed*), sorting of remote files. All testable without I/O. | nothing |
| `application/` | Use cases: `HostService` (CRUD; the secret goes to the vault and is deleted along with the host), `ConnectionService` (resolves group, jumps and credentials, then connects), `SessionService` (live sessions), `TransferService`, `TunnelService`, `KeychainService`, `LogService`, `BackupService`, `TeamService` (team vaults) and the importers in `import/`. `ports.rs` holds the traits that the infrastructure implements. | `domain` |
| `infrastructure/` | Adapters: `ssh/` (russh: connection, jumps, proxy, agent, tunnels, shell and SFTP), `terminal/` (local, serial, Telnet), `vault_cipher.rs` (backup and team vaults), `team_files.rs` (the folder or Git repository of a vault), `secrets/` (keyring), `persistence/` (JSON collections with atomic writes), `known_hosts_file.rs` (OpenSSH format). | `domain`, `application::ports` |
| `commands/` | Thin `#[tauri::command]` commands: they convert types and errors, with no business rules. `sessions.rs` implements the `SessionSink` port with a `tauri::ipc::Channel`. | `application` |
| `state.rs` | Composition root: the only place that knows the concrete implementations and injects them into the services. | everything |

Replacing JSON with SQLite, or the keyring with another vault, means writing a new implementation of the trait and changing one line in `state.rs`.

### Frontend: `src`

| Folder | Role |
| --- | --- |
| `api/` | The layer that talks to the backend. `gateway.ts` is the only file that calls `invoke`, and it turns any failure into a typed `AppError`. `types.ts` mirrors the Rust types. |
| `state/` | Zustand stores: hosts and groups, keychain, tabs and panes (metadata only), files, transfers, preferences and a dialog queue that returns a `Promise`. |
| `services/` | Interface use cases. `connectFlow.ts` drives the connection (asks for the password, shows the server key, retries). `TerminalSession` owns the xterm and the session, outside React. |
| `features/` | One folder per screen, plus `shell/` (bar, navigation, palette) and `editors/` (drawer forms). |
| `components/` | Reusable pieces: `Modal`, `DialogHost`, menus, fields, icons. |

### How a connection happens

```mermaid
sequenceDiagram
  participant UI as Tab (xterm)
  participant F as connectFlow.ts
  participant B as SessionService
  participant S as SSH server
  UI->>F: click on the host
  F->>B: session_open(hostId, size, Channel)
  B->>S: TCP + key exchange
  S-->>B: server public key
  alt unknown key
    B-->>F: hostKeyUnknown error (fingerprint)
    F->>UI: "New server" dialog
    F->>B: session_open(..., acceptFingerprint)
  end
  B->>S: authenticates (keychain password or key)
  B->>S: opens channel, requests xterm-256color PTY and shell
  B-->>F: sessionId
  S-->>UI: base64 bytes through the Channel
  UI->>B: keys (session_write) and resize (session_resize)
```

Details that matter:

- Server bytes travel as **base64** through a `Channel` that belongs only to that session. A UTF-8 character split between two packets doesn't break, and there are no global events competing.
- The fingerprint is only written to known_hosts if it is **exactly** the one the user approved. If the server changes its key between the dialog and the new attempt, the connection is refused.
- If saving the password to the vault fails (for example, on Linux without GNOME Keyring), the connection continues and the interface shows a warning.
- When the shell ends (`exit`), the session is removed automatically and the connection is closed.

## Security

- No password, passphrase or keychain key on disk: only in the system vault, under the `dev.kestrel.ssh` service. The exceptions are the backup and the team vaults, encrypted with the password you choose.
- Terminal recording is off by default: the output is stored on disk unencrypted and may contain secrets.
- Forwarding the ssh-agent lets whoever administers the server use your keys while you are connected. It is off by default.
- The app has its own known_hosts, in the OpenSSH format, and doesn't touch your `~/.ssh/known_hosts`.
- Restricted CSP in `tauri.conf.json` and a minimal *capability* (`core:default`, the file dialogs and opening links in the browser).
- Deleting a host also deletes its secret from the vault.

## Where the data is stored

In the app's data folder (`dev.kestrel.ssh`):

- Linux: `~/.local/share/dev.kestrel.ssh/`
- macOS: `~/Library/Application Support/dev.kestrel.ssh/`
- Windows: `%APPDATA%\dev.kestrel.ssh\`

Files: `hosts.json`, `groups.json`, `keys.json`, `identities.json`, `tunnels.json`, `snippets.json`, `workspaces.json`, `history.json`, `known_hosts` and the recordings, if you turn them on.

## Running

### Requirements

- Stable [Rust](https://rustup.rs) (1.80 or newer) and Node.js 20 or newer.
- The Tauri dependencies for your system: see <https://tauri.app/start/prerequisites/>. On Ubuntu/Debian:

```bash
sudo apt install libwebkit2gtk-4.1-dev build-essential curl wget file \
  libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev
```

On Linux, saving passwords requires an active Secret Service (GNOME Keyring or KWallet), which most desktops already include.

### Development

```bash
npm install
npm run tauri dev
```

### Building the installer

```bash
npm run tauri build
```

The installer is written to `src-tauri/target/release/bundle/`. For the executable only, without packaging: `npm run tauri build -- --no-bundle`.

### Versions and automatic updates

Each push to `main` runs the `.github/workflows/ci.yml` workflow, which tests, builds, signs and
publishes a new version for Linux (`.AppImage` and `.deb`) in
[Releases](https://github.com/Ferrugem-de-Minas/kestrel-ssh/releases). Documentation-only changes don't
produce a version.

The installed app checks for a new version when it opens and every 5 minutes, downloads it in the
background and asks before restarting. Prefer the **AppImage**: it updates without asking for a
password. The `.deb` asks for the computer's password on each update.

The version number is the `<major>.<minor>` from `tauri.conf.json` plus the workflow run number.

## Tests

```bash
cd src-tauri
cargo test          # domain, application and infrastructure tests
cargo clippy --all-targets
```

There is also an end-to-end test against a real OpenSSH server (`src-tauri/tests/ssh_integration.rs`). It covers passwords, keys, identities, ssh-agent, interactive mode, jumps, proxies, tunnels, files in both directions, Telnet, recording, backup and blocking of a changed key. Without the variables below it is skipped:

```bash
KESTREL_IT_HOST=127.0.0.1 KESTREL_IT_PORT=2222 \
KESTREL_IT_USER=user KESTREL_IT_PASSWORD='password' \
KESTREL_IT_KEY=/path/to/key KESTREL_IT_KEY_PASSPHRASE='passphrase' \
KESTREL_IT_INTERACTIVE_PORT=2223 \
cargo test --test ssh_integration -- --nocapture
```

`KESTREL_IT_INTERACTIVE_PORT` is optional: an sshd port that only accepts interactive mode.

## Team vaults

In **Settings → Team vaults**, choose a group, a password and where the vault goes: a private Git repository (Kestrel uses the Git login of your computer) or a folder that everyone sees, such as a network share, Syncthing or Nextcloud. The others choose **Join a vault** and type the same password.

- Everything is encrypted before it leaves your computer, one file per item. Whoever stores the files sees how many items there are and when they changed, not the names of hosts or what is in them.
- Vaults sync when the app opens, every five minutes and with **Sync**. If the same item changed on both sides, nothing is overwritten: you choose which one stays.
- An empty or missing folder never deletes your hosts, and a sync that would delete many of them asks first.
- Without **Share passwords and private keys too**, each person uses their own login.
- Everyone who has the password can read and change everything in the vault. When someone leaves the team, use **Change password**, and also change the passwords and keys on the servers: that person already had them.

## Not available yet

- Shared terminal sessions, and different permissions for each person in a team vault: they depend on a server.
- Hardware keys (FIDO2) and biometrics.
- Importing from SecureCRT and cloud providers.
- Hashed lines (`|1|`) and host certificates in known_hosts (currently ignored).

## License

MIT (see [LICENSE](LICENSE)).
