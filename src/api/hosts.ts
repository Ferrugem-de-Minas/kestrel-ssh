import { call } from "./gateway";
import type { Host, HostDraft, SecretChange } from "./types";

export const hostsApi = {
  list: () => call<Host[]>("hosts_list"),
  create: (draft: HostDraft, secret: SecretChange) => call<Host>("host_create", { draft, secret }),
  update: (id: string, draft: HostDraft, secret: SecretChange) => call<Host>("host_update", { id, draft, secret }),
  remove: (id: string) => call<void>("host_delete", { id }),
};
