import { create } from "zustand";
import { hostsApi } from "../api/hosts";
import type { Host, HostDraft, SecretChange } from "../api/types";

interface HostsState {
  hosts: Host[];
  loaded: boolean;
  load: () => Promise<void>;
  save: (id: string | null, draft: HostDraft, secret: SecretChange) => Promise<Host>;
  remove: (id: string) => Promise<void>;
  /** Atualiza um host em memória (ex.: depois de lembrar a senha). */
  refresh: () => Promise<void>;
}

export const useHosts = create<HostsState>((set, get) => ({
  hosts: [],
  loaded: false,
  load: async () => {
    const hosts = await hostsApi.list();
    set({ hosts, loaded: true });
  },
  refresh: () => get().load(),
  save: async (id, draft, secret) => {
    const host = id ? await hostsApi.update(id, draft, secret) : await hostsApi.create(draft, secret);
    await get().load();
    return host;
  },
  remove: async (id) => {
    await hostsApi.remove(id);
    set({ hosts: get().hosts.filter((h) => h.id !== id) });
  },
}));

/** Agrupa hosts pelo nome do grupo; sem grupo vai para "". */
export function groupHosts(hosts: Host[], filter: string): [string, Host[]][] {
  const q = filter.trim().toLowerCase();
  const visible = q
    ? hosts.filter((h) =>
        [h.label, h.hostname, h.username, h.group ?? ""].some((f) => f.toLowerCase().includes(q)),
      )
    : hosts;
  const groups = new Map<string, Host[]>();
  for (const h of visible) {
    const key = h.group ?? "";
    groups.set(key, [...(groups.get(key) ?? []), h]);
  }
  return [...groups.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
}
