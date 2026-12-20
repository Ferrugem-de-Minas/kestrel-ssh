import { tr } from "../lib/i18n";
import { create } from "zustand";
import { errorMessage } from "../api/errors";
import { sessionsApi } from "../api/sessions";
import type { Host } from "../api/types";
import { withAnswers } from "../services/connectFlow";
import { useUi } from "./uiStore";

export type SideId = "left" | "right";

/** Um lado da tela de arquivos: este computador, ou um host com sua própria conexão. */
export interface Side {
  kind: "local" | "host" | "none";
  hostId: string | null;
  name: string;
  sessionId: string | null;
  status: "ready" | "connecting" | "error";
  error: string | null;
}

const local: Side = { kind: "local", hostId: null, name: tr("Este computador", "This computer"), sessionId: null, status: "ready", error: null };
const none: Side = { ...local, kind: "none", name: tr("Escolher", "Choose") };

interface FilesState {
  left: Side;
  right: Side;
  patch: (side: SideId, patch: Partial<Side>) => void;
  /** Volta para a lista de hosts. */
  choose: (side: SideId) => void;
  openLocal: (side: SideId) => void;
  connect: (side: SideId, host: Host) => Promise<void>;
}

/** Cada conexão nova num lado invalida a anterior que ainda estava em andamento. */
const attempts: Record<SideId, number> = { left: 0, right: 0 };

export const useFiles = create<FilesState>((set, get) => {
  const release = (side: SideId) => {
    attempts[side]++;
    const { sessionId } = get()[side];
    if (sessionId) sessionsApi.close(sessionId).catch(() => {});
  };
  return {
    left: local,
    right: none,
    patch: (side, patch) => set({ [side]: { ...get()[side], ...patch } } as Pick<FilesState, SideId>),
    choose: (side) => {
      release(side);
      get().patch(side, none);
    },
    openLocal: (side) => {
      release(side);
      get().patch(side, local);
    },
    connect: async (side, host) => {
      release(side);
      const attempt = attempts[side];
      const { patch } = get();
      patch(side, { kind: "host", hostId: host.id, name: host.label, sessionId: null, status: "connecting", error: null });
      const size = { cols: 80, rows: 24 };
      try {
        const { sessionId, warning } = await withAnswers((answers) =>
          sessionsApi.open({ target: { type: "host", hostId: host.id }, size, answers, shell: false }, () => {}),
        );
        if (attempts[side] !== attempt) {
          await sessionsApi.close(sessionId).catch(() => {});
          return;
        }
        patch(side, { sessionId, status: "ready" });
        if (warning) useUi.getState().notify(warning, "error");
      } catch (e) {
        if (attempts[side] === attempt) patch(side, { status: "error", error: errorMessage(e) });
      }
    },
  };
});

/** Abre a tela de arquivos com o host do lado direito. */
export function openHostFiles(host: Host) {
  useUi.getState().show({ kind: "files" });
  return useFiles.getState().connect("right", host);
}
