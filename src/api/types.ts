// Espelho dos tipos que o backend Rust serializa (camelCase).

export type AuthMethod =
  | { type: "password" }
  | { type: "privateKey"; keyPath: string }
  | { type: "storedKey"; keyId: string }
  | { type: "identity"; identityId: string }
  | { type: "agent" }
  | { type: "interactive" }
  | { type: "inherit" };

export type Protocol = "ssh" | "mosh" | "telnet";

export interface Proxy {
  kind: "socks5" | "http";
  host: string;
  port: number;
  username: string | null;
}

export interface EnvVar {
  name: string;
  value: string;
}

export interface HostOptions {
  protocol: Protocol;
  tags: string[];
  jumpHostIds: string[];
  proxy: Proxy | null;
  agentForwarding: boolean;
  startupSnippetId: string | null;
  env: EnvVar[];
  theme: string | null;
  color: string | null;
  notes: string | null;
  favorite: boolean;
}

export interface HostDraft extends HostOptions {
  label: string;
  hostname: string;
  port: number;
  username: string;
  auth: AuthMethod;
  group: string | null;
}

export interface Host extends HostDraft {
  id: string;
  hasSavedSecret: boolean;
  createdAt: number;
  updatedAt: number;
  lastConnectedAt: number | null;
  os: string | null;
}

/** O id é o caminho: "Produção/Web". Campos preenchidos valem para os hosts que não definem o seu. */
export interface Group {
  path: string;
  username: string | null;
  auth: AuthMethod | null;
  jumpHostIds: string[];
  startupSnippetId: string | null;
  theme: string | null;
  env: EnvVar[];
}

/** O que fazer com a senha/passphrase no keychain ao salvar. */
export type SecretChange = { action: "keep" } | { action: "set"; value: string } | { action: "clear" };

export type KeyKind = "ed25519" | "ecdsaP256" | "ecdsaP384" | "ecdsaP521" | "rsa2048" | "rsa4096";

export interface KeyEntry {
  id: string;
  label: string;
  algorithm: string;
  publicKey: string;
  fingerprint: string;
  certificate: string | null;
  hasPassphrase: boolean;
  createdAt: number;
}

export interface Identity {
  id: string;
  label: string;
  username: string;
  keyId: string | null;
  hasPassword: boolean;
}

export interface PtySize {
  cols: number;
  rows: number;
}

export type SessionTarget =
  | { type: "host"; hostId: string }
  | { type: "quick"; username: string; hostname: string; port: number }
  | { type: "local" }
  | { type: "serial"; path: string; baudRate: number };

/** Respostas já dadas pelo usuário nesta tentativa de conexão. */
export interface ConnectAnswers {
  secrets: Record<string, { value: string; remember: boolean }>;
  acceptFingerprints: string[];
}

export interface OpenSessionRequest {
  target: SessionTarget;
  size: PtySize;
  answers: ConnectAnswers;
  shell: boolean;
  command?: string | null;
  record?: boolean;
}

export type SessionEvent =
  | { type: "data"; data: string }
  | { type: "ended"; exitStatus: number | null; reason: string | null };

export interface FileEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  modified: number | null;
  permissions: number | null;
}

/** Id da sessão, ou `null` para este computador. */
export type Endpoint = string | null;

export interface TransferProgress {
  file: string;
  transferred: number;
  total: number;
  filesDone: number;
  filesTotal: number;
}

export interface TransferSummary {
  files: number;
  bytes: number;
  skipped: number;
}

export interface SnippetDraft {
  name: string;
  command: string;
  package: string | null;
  hostIds: string[];
}

export interface Snippet extends SnippetDraft {
  id: string;
}

export type TunnelKind = "local" | "remote" | "dynamic";

export interface Tunnel {
  id: string;
  label: string;
  kind: TunnelKind;
  hostId: string;
  bindAddress: string;
  bindPort: number;
  targetHost: string;
  targetPort: number;
}

export interface TunnelStatus {
  id: string;
  running: boolean;
  connections: number;
  error: string | null;
}

export interface KnownHost {
  pattern: string;
  key: { algorithm: string; openssh: string; fingerprint: string };
}

export interface LogEntry {
  id: string;
  hostId: string | null;
  title: string;
  address: string;
  protocol: string;
  startedAt: number;
  endedAt: number | null;
  status: "active" | "ended" | "failed";
  error: string | null;
  hasRecording: boolean;
  bookmarked: boolean;
}

export type PaneLayout = "grid" | "columns" | "rows" | "focus";

export interface WorkspaceTemplate {
  id: string;
  name: string;
  layout: PaneLayout;
  panes: { hostId: string | null; title: string | null; command: string | null }[];
}

export type ImportFormat = "sshConfig" | "csv" | "putty" | "mobaXterm";

export interface ImportCandidate {
  draft: HostDraft;
  password: string | null;
  jumps: string[];
  duplicate: boolean;
}

export interface AuthPrompt {
  id: string;
  host: string;
  title: string;
  instructions: string;
  fields: { label: string; echo: boolean }[];
}

export type TeamLocation = { type: "folder"; path: string } | { type: "git"; url: string };

/** Cofre de equipe: um grupo de hosts compartilhado, cifrado, por uma pasta ou um repositório. */
export interface Team {
  id: string;
  name: string;
  location: TeamLocation;
  group: string;
  secrets: boolean;
  lastSync: number | null;
}

export type NewTeam = Pick<Team, "name" | "location" | "group" | "secrets">;

export type TeamChoice = "mine" | "theirs";

export interface TeamConflict {
  item: string;
  label: string;
  kind: "host" | "group" | "key" | "identity" | "snippet";
  deletedHere: boolean;
  deletedThere: boolean;
}

export interface SyncReport {
  sent: string[];
  received: string[];
  deletedHere: string[];
  deletedThere: string[];
  conflicts: TeamConflict[];
  warnings: string[];
  /** Exclusões demais para fazer sem perguntar. Com algo aqui, nada foi mudado. */
  askDeletions: string[];
}
