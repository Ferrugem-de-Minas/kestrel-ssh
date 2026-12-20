import { create } from "zustand";
import { groupsApi, hostsApi } from "../api/hosts";
import type { Group, Host, HostDraft, SecretChange } from "../api/types";

interface HostsState {
  hosts: Host[];
  groups: Group[];
  loaded: boolean;
  load: () => Promise<void>;
  save: (id: string | null, draft: HostDraft, secret: SecretChange, proxySecret?: SecretChange) => Promise<Host>;
  remove: (id: string) => Promise<void>;
  saveGroup: (previous: string | null, group: Group) => Promise<Group>;
  removeGroup: (path: string) => Promise<void>;
}

export const useHosts = create<HostsState>((set, get) => ({
  hosts: [],
  groups: [],
  loaded: false,
  load: async () => {
    const [hosts, groups] = await Promise.all([hostsApi.list(), groupsApi.list()]);
    set({ hosts, groups, loaded: true });
  },
  save: async (id, draft, secret, proxySecret) => {
    const host = id
      ? await hostsApi.update(id, draft, secret, proxySecret)
      : await hostsApi.create(draft, secret, proxySecret);
    await get().load();
    return host;
  },
  remove: async (id) => {
    await hostsApi.remove(id);
    set({ hosts: get().hosts.filter((h) => h.id !== id) });
  },
  saveGroup: async (previous, group) => {
    const saved = await groupsApi.save(previous, group);
    await get().load();
    return saved;
  },
  removeGroup: async (path) => {
    await groupsApi.remove(path);
    await get().load();
  },
}));

export const findHost = (id: string | null | undefined) => useHosts.getState().hosts.find((h) => h.id === id);

/** O host está em `group` ou num subgrupo dele. */
export const inGroup = (path: string | null, group: string) => path === group || !!path?.startsWith(`${group}/`);

/** Todos os caminhos de grupo: os salvos, os usados por hosts e os pais de cada um. */
export function allGroupPaths(hosts: Host[], groups: Group[]): string[] {
  const paths = new Set<string>();
  for (const p of [...groups.map((g) => g.path), ...hosts.map((h) => h.group)]) {
    const parts = p?.split("/") ?? [];
    parts.forEach((_, i) => paths.add(parts.slice(0, i + 1).join("/")));
  }
  return [...paths].sort((a, b) => a.localeCompare(b));
}

/** O valor do grupo mais próximo que define `key` (para mostrar o que será herdado). */
export function inherited<K extends "username" | "auth" | "theme" | "startupSnippetId">(
  groups: Group[],
  path: string | null,
  key: K,
): Group[K] | null {
  const near = groups
    .filter((g) => inGroup(path, g.path) && g[key])
    .sort((a, b) => b.path.length - a.path.length)[0];
  return near?.[key] ?? null;
}

export const emptyOptions = {
  protocol: "ssh" as const,
  tags: [],
  jumpHostIds: [],
  proxy: null,
  agentForwarding: false,
  startupSnippetId: null,
  env: [],
  theme: null,
  color: null,
  notes: null,
  favorite: false,
};

/** Só os campos editáveis de um host, para salvar de novo ou duplicar. */
export function toDraft(h: Host): HostDraft {
  const { id: _i, hasSavedSecret: _s, createdAt: _c, updatedAt: _u, lastConnectedAt: _l, os: _o, ...draft } = h;
  return draft;
}
