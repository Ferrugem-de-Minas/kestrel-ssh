import { call } from "./gateway";
import type { ConnectAnswers, Tunnel, TunnelStatus } from "./types";

export const tunnelsApi = {
  list: () => call<Tunnel[]>("tunnels_list"),
  save: (tunnel: Tunnel) => call<Tunnel>("tunnel_save", { tunnel }),
  remove: (id: string) => call<void>("tunnel_delete", { id }),
  start: (id: string, answers: ConnectAnswers) => call<string | null>("tunnel_start", { id, answers }),
  stop: (id: string) => call<void>("tunnel_stop", { id }),
  statuses: () => call<TunnelStatus[]>("tunnel_statuses"),
};
