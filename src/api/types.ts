// Espelho dos tipos que o backend Rust serializa (camelCase).

export type AuthMethod = { type: "password" } | { type: "privateKey"; keyPath: string };

export interface Host {
  id: string;
  label: string;
  hostname: string;
  port: number;
  username: string;
  auth: AuthMethod;
  group: string | null;
  hasSavedSecret: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface HostDraft {
  label: string;
  hostname: string;
  port: number;
  username: string;
  auth: AuthMethod;
  group: string | null;
}

/** O que fazer com a senha/passphrase no keychain ao salvar. */
export type SecretChange = { action: "keep" } | { action: "set"; value: string } | { action: "clear" };

export interface PtySize {
  cols: number;
  rows: number;
}

export interface OpenSessionRequest {
  hostId: string;
  size: PtySize;
  secret?: string | null;
  rememberSecret?: boolean;
  acceptFingerprint?: string | null;
}

export type SessionEvent =
  | { type: "data"; data: string }
  | { type: "ended"; exitStatus: number | null; reason: string | null };

export interface RemoteEntry {
  name: string;
  path: string;
  isDir: boolean;
  isSymlink: boolean;
  size: number;
  modified: number | null;
  permissions: number | null;
}

export interface Snippet {
  id: string;
  name: string;
  command: string;
}

export interface SnippetDraft {
  name: string;
  command: string;
}

export interface KnownHost {
  pattern: string;
  key: { algorithm: string; openssh: string; fingerprint: string };
}
