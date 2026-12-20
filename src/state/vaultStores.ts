import { create } from "zustand";
import { keychainApi } from "../api/keychain";
import { snippetsApi } from "../api/snippets";
import { tunnelsApi } from "../api/tunnels";
import type { Identity, KeyEntry, Snippet, SnippetDraft, Tunnel, TunnelStatus, WorkspaceTemplate } from "../api/types";
import { workspacesApi } from "../api/vault";

interface KeychainState {
  keys: KeyEntry[];
  identities: Identity[];
  load: () => Promise<void>;
}

export const useKeychain = create<KeychainState>((set) => ({
  keys: [],
  identities: [],
  load: async () => {
    const [keys, identities] = await Promise.all([keychainApi.keys(), keychainApi.identities()]);
    set({ keys, identities });
  },
}));

interface SnippetsState {
  snippets: Snippet[];
  load: () => Promise<void>;
  save: (id: string | null, draft: SnippetDraft) => Promise<void>;
  remove: (id: string) => Promise<void>;
}

export const useSnippets = create<SnippetsState>((set, get) => ({
  snippets: [],
  load: async () => set({ snippets: await snippetsApi.list() }),
  save: async (id, draft) => {
    await snippetsApi.save(id, draft);
    await get().load();
  },
  remove: async (id) => {
    await snippetsApi.remove(id);
    set({ snippets: get().snippets.filter((s) => s.id !== id) });
  },
}));

interface TunnelsState {
  tunnels: Tunnel[];
  statuses: Record<string, TunnelStatus>;
  /** Túneis conectando agora. */
  starting: string[];
  load: () => Promise<void>;
  refresh: () => Promise<void>;
  setStarting: (id: string, on: boolean) => void;
}

export const useTunnels = create<TunnelsState>((set, get) => ({
  tunnels: [],
  statuses: {},
  starting: [],
  load: async () => {
    set({ tunnels: await tunnelsApi.list() });
    await get().refresh();
  },
  refresh: async () => {
    const list = await tunnelsApi.statuses();
    set({ statuses: Object.fromEntries(list.map((s) => [s.id, s])) });
  },
  setStarting: (id, on) => set({ starting: on ? [...get().starting, id] : get().starting.filter((x) => x !== id) }),
}));

interface WorkspacesState {
  workspaces: WorkspaceTemplate[];
  load: () => Promise<void>;
}

export const useWorkspaces = create<WorkspacesState>((set) => ({
  workspaces: [],
  load: async () => set({ workspaces: await workspacesApi.list() }),
}));
