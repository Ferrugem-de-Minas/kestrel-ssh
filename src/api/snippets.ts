import { call } from "./gateway";
import type { Snippet, SnippetDraft } from "./types";

export const snippetsApi = {
  list: () => call<Snippet[]>("snippets_list"),
  save: (id: string | null, draft: SnippetDraft) => call<Snippet>("snippet_save", { id, draft }),
  remove: (id: string) => call<void>("snippet_delete", { id }),
};
