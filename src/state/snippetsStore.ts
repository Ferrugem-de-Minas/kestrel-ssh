import { create } from "zustand";
import { snippetsApi } from "../api/snippets";
import type { Snippet, SnippetDraft } from "../api/types";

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
