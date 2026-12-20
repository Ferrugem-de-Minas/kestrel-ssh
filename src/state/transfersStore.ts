import { tr } from "../lib/i18n";
import { create } from "zustand";
import { toAppError } from "../api/errors";
import { filesApi } from "../api/files";
import type { Endpoint, TransferProgress } from "../api/types";
import { baseName, plural } from "../lib/format";
import { useUi } from "./uiStore";

export interface Transfer {
  id: string;
  title: string;
  route: string;
  status: "running" | "done" | "error" | "cancelled";
  progress: TransferProgress | null;
  error: string | null;
}

interface TransfersState {
  transfers: Transfer[];
  patch: (id: string, patch: Partial<Transfer>) => void;
  clear: () => void;
}

export const useTransfers = create<TransfersState>((set, get) => ({
  transfers: [],
  patch: (id, patch) => set({ transfers: get().transfers.map((t) => (t.id === id ? { ...t, ...patch } : t)) }),
  clear: () => set({ transfers: get().transfers.filter((t) => t.status === "running") }),
}));

export interface Place {
  endpoint: Endpoint;
  name: string;
}

/** Copia e acompanha o progresso. Devolve se terminou com sucesso. */
export async function transfer(from: Place, paths: string[], to: Place, destDir: string): Promise<boolean> {
  const id = crypto.randomUUID();
  const { patch } = useTransfers.getState();
  const title = paths.length === 1 ? baseName(paths[0]) : tr(`${baseName(paths[0])} e mais ${paths.length - 1}`, `${baseName(paths[0])} and ${paths.length - 1} more`);
  const entry: Transfer = { id, title, route: `${from.name} → ${to.name}`, status: "running", progress: null, error: null };
  useTransfers.setState((s) => ({ transfers: [entry, ...s.transfers].slice(0, 50) }));
  const notify = useUi.getState().notify;
  try {
    const r = await filesApi.transfer(id, from.endpoint, paths, to.endpoint, destDir, (progress) => patch(id, { progress }));
    patch(id, { status: "done" });
    const skipped = r.skipped ? tr(` ${plural(r.skipped, "item ignorado", "itens ignorados")} (links para pastas).`, ` ${plural(r.skipped, "item skipped", "items skipped")} (links to folders).`) : "";
    notify(`${title}: ${plural(r.files, tr("arquivo copiado", "file copied"), tr("arquivos copiados", "files copied"))}.${skipped}`);
    return true;
  } catch (e) {
    const err = toAppError(e);
    const cancelled = err.kind === "cancelled";
    patch(id, { status: cancelled ? "cancelled" : "error", error: cancelled ? null : err.message });
    if (!cancelled) notify(err.message, "error");
    return false;
  }
}
