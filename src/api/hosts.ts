import { call } from "./gateway";
import type { Group, Host, HostDraft, SecretChange } from "./types";

export const hostsApi = {
  list: () => call<Host[]>("hosts_list"),
  create: (draft: HostDraft, secret: SecretChange, proxySecret?: SecretChange) =>
    call<Host>("host_create", { draft, secret, proxySecret }),
  update: (id: string, draft: HostDraft, secret: SecretChange, proxySecret?: SecretChange) =>
    call<Host>("host_update", { id, draft, secret, proxySecret }),
  remove: (id: string) => call<void>("host_delete", { id }),
};

export const groupsApi = {
  list: () => call<Group[]>("groups_list"),
  save: (previous: string | null, group: Group) => call<Group>("group_save", { previous, group }),
  remove: (path: string) => call<void>("group_delete", { path }),
};
