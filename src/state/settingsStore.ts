import { create } from "zustand";
import { persist } from "zustand/middleware";

export interface Settings {
  appTheme: "system" | "dark" | "light";
  terminalTheme: string;
  fontFamily: string;
  fontSize: number;
  lineHeight: number;
  cursorStyle: "bar" | "block" | "underline";
  cursorBlink: boolean;
  scrollback: number;
  copyOnSelect: boolean;
  rightClickPastes: boolean;
  autocomplete: boolean;
  recordSessions: boolean;
  confirmClose: boolean;
  hostView: "grid" | "list";
  hostSort: "name" | "recent";
  showHiddenFiles: boolean;
}

export const defaults: Settings = {
  appTheme: "system",
  terminalTheme: "kestrel",
  fontFamily: "JetBrains Mono Variable",
  fontSize: 13.5,
  lineHeight: 1.25,
  cursorStyle: "bar",
  cursorBlink: true,
  scrollback: 10000,
  copyOnSelect: false,
  rightClickPastes: false,
  autocomplete: true,
  recordSessions: false,
  confirmClose: true,
  hostView: "grid",
  hostSort: "name",
  showHiddenFiles: false,
};

interface SettingsState extends Settings {
  set: (patch: Partial<Settings>) => void;
}

export const useSettings = create<SettingsState>()(
  persist((set) => ({ ...defaults, set: (patch) => set(patch) }), { name: "kestrel-settings" }),
);

/** Só os valores, sem as funções: é o que vai para o backup. */
export function currentSettings(): Settings {
  const { set: _, ...values } = useSettings.getState();
  return values;
}

/** Aplica preferências de um backup, ignorando chaves desconhecidas ou de outro tipo. */
export function restoreSettings(raw: unknown) {
  if (!raw || typeof raw !== "object") return;
  const known = Object.entries(raw).filter(([k, v]) => k in defaults && typeof v === typeof defaults[k as keyof Settings]);
  useSettings.getState().set(Object.fromEntries(known));
}

const systemDark = window.matchMedia("(prefers-color-scheme: dark)");

/** Mantém `data-theme` no <html> de acordo com a preferência e com o sistema. */
export function watchAppTheme() {
  const apply = () => {
    const { appTheme } = useSettings.getState();
    const dark = appTheme === "dark" || (appTheme === "system" && systemDark.matches);
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  };
  apply();
  useSettings.subscribe(apply);
  systemDark.addEventListener("change", apply);
}
