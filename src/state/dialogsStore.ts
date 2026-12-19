import { create } from "zustand";

/**
 * Diálogos que o fluxo de conexão precisa abrir no meio de uma operação
 * assíncrona. `request` devolve uma Promise resolvida quando o usuário responde.
 */
export type DialogRequest =
  | { type: "secret"; hostLabel: string; isPassphrase: boolean; retry: boolean }
  | { type: "trustHostKey"; host: string; port: number; algorithm: string; fingerprint: string }
  | { type: "hostKeyChanged"; host: string; port: number; algorithm: string; fingerprint: string }
  | { type: "text"; title: string; label: string; initial?: string }
  | { type: "confirm"; title: string; message: string; danger?: boolean; confirmLabel?: string };

export type SecretAnswer = { secret: string; remember: boolean } | null;

interface Pending {
  id: number;
  request: DialogRequest;
  resolve: (value: unknown) => void;
}

interface DialogsState {
  current: Pending | null;
  request: <T>(req: DialogRequest) => Promise<T>;
  answer: (value: unknown) => void;
}

let nextId = 0;

export const useDialogs = create<DialogsState>((set, get) => ({
  current: null,
  request: <T,>(request: DialogRequest) =>
    new Promise<T>((resolve) => {
      // Se já havia um diálogo aberto, ele é cancelado.
      get().current?.resolve(null);
      set({ current: { id: ++nextId, request, resolve: resolve as (v: unknown) => void } });
    }),
  answer: (value) => {
    const c = get().current;
    set({ current: null });
    c?.resolve(value);
  },
}));

export const dialogs = {
  askSecret: (hostLabel: string, isPassphrase: boolean, retry = false) =>
    useDialogs.getState().request<SecretAnswer>({ type: "secret", hostLabel, isPassphrase, retry }),
  askText: (title: string, label: string, initial?: string) =>
    useDialogs.getState().request<string | null>({ type: "text", title, label, initial }),
  confirm: (title: string, message: string, opts: { danger?: boolean; confirmLabel?: string } = {}) =>
    useDialogs.getState().request<boolean | null>({ type: "confirm", title, message, ...opts }).then(Boolean),
};
