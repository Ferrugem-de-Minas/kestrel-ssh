import { call } from "./gateway";
import type { KnownHost } from "./types";

export const knownHostsApi = {
  list: () => call<KnownHost[]>("known_hosts_list"),
  forget: (pattern: string, fingerprint: string) => call<void>("known_host_forget", { pattern, fingerprint }),
  /** Copia do ~/.ssh/known_hosts; devolve quantas chaves entraram. */
  import: () => call<number>("known_hosts_import"),
};
