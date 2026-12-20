import { call } from "./gateway";
import type { ConnectAnswers, Identity, KeyEntry, KeyKind, SecretChange } from "./types";

export interface KeyImport {
  label: string;
  pem?: string;
  path?: string;
  passphrase?: string;
  savePassphrase: boolean;
}

export const keychainApi = {
  keys: () => call<KeyEntry[]>("keys_list"),
  generate: (label: string, kind: KeyKind, passphrase: string, savePassphrase: boolean) =>
    call<KeyEntry>("key_generate", { label, kind, passphrase, savePassphrase }),
  import: (k: KeyImport) => call<KeyEntry>("key_import", { ...k }),
  update: (id: string, label: string, certificate: string | null) =>
    call<KeyEntry>("key_update", { id, label, certificate }),
  remove: (id: string) => call<void>("key_delete", { id }),
  saveToDisk: (id: string, path: string) => call<void>("key_save_to_disk", { id, path }),
  install: (id: string, hostId: string, answers: ConnectAnswers) => call<void>("key_install", { id, hostId, answers }),
  identities: () => call<Identity[]>("identities_list"),
  saveIdentity: (
    id: string | null,
    draft: { label: string; username: string; keyId: string | null },
    password: SecretChange,
  ) => call<Identity>("identity_save", { id, draft, password }),
  removeIdentity: (id: string) => call<void>("identity_delete", { id }),
};
