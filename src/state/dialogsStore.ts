import { create } from "zustand";

/**
 * Diálogos que um fluxo assíncrono precisa abrir no meio do caminho.
 * `request` devolve uma Promise resolvida quando o usuário responde; pedidos
 * simultâneos (um workspace conectando vários hosts) esperam a vez numa fila.
 */
export type DialogRequest =
  | { type: "secret"; hostLabel: string; isPassphrase: boolean; retry: boolean }
  | { type: "trustHostKey"; host: string; port: number; algorithm: string; fingerprint: string }
  | { type: "hostKeyChanged"; host: string; port: number; algorithm: string; fingerprint: string }
  | { type: "form"; title: string; message?: string; fields: FormField[]; submitLabel?: string }
  | { type: "confirm"; title: string; message: string; danger?: boolean; confirmLabel?: string }
  | { type: "pickHosts"; title: string; submitLabel: string; selected: string[]; single?: boolean };

export interface FormField {
  name: string;
  label: string;
  initial?: string;
  secret?: boolean;
  placeholder?: string;
}

export type SecretAnswer = { secret: string; remember: boolean } | null;

interface Pending {
  id: number;
  request: DialogRequest;
  resolve: (value: unknown) => void;
}

interface DialogsState {
  queue: Pending[];
  request: <T>(req: DialogRequest) => Promise<T>;
  answer: (value: unknown) => void;
}

let nextId = 0;

export const useDialogs = create<DialogsState>((set, get) => ({
  queue: [],
  request: <T,>(request: DialogRequest) =>
    new Promise<T>((resolve) =>
      set({ queue: [...get().queue, { id: ++nextId, request, resolve: resolve as (v: unknown) => void }] }),
    ),
  answer: (value) => {
    const [current, ...queue] = get().queue;
    set({ queue });
    current?.resolve(value);
  },
}));

const ask = <T,>(r: DialogRequest) => useDialogs.getState().request<T>(r);

export const dialogs = {
  askSecret: (hostLabel: string, isPassphrase: boolean, retry = false) =>
    ask<SecretAnswer>({ type: "secret", hostLabel, isPassphrase, retry }),
  askText: async (title: string, label: string, initial?: string) => {
    const r = await ask<Record<string, string> | null>({
      type: "form",
      title,
      fields: [{ name: "value", label, initial }],
    });
    return r?.value.trim() || null;
  },
  askForm: (title: string, fields: FormField[], opts: { message?: string; submitLabel?: string } = {}) =>
    ask<Record<string, string> | null>({ type: "form", title, fields, ...opts }),
  confirm: (title: string, message: string, opts: { danger?: boolean; confirmLabel?: string } = {}) =>
    ask<boolean | null>({ type: "confirm", title, message, ...opts }).then(Boolean),
  pickHosts: (title: string, submitLabel: string, selected: string[] = [], single = false) =>
    ask<string[] | null>({ type: "pickHosts", title, submitLabel, selected, single }),
};
