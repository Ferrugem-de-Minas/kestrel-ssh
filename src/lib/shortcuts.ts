/**
 * Atalhos do app. Dentro do terminal só valem combinações que o shell não usa
 * (Ctrl+Shift, Ctrl+Tab, Alt+número): Ctrl+K sozinho continua apagando a linha.
 */
export type ShortcutId =
  | "palette"
  | "newLocal"
  | "closePane"
  | "split"
  | "find"
  | "broadcast"
  | "hosts"
  | "nextTab"
  | "previousTab"
  | "zoomIn"
  | "zoomOut"
  | "zoomReset";

export const isMac = navigator.platform.startsWith("Mac");

export const shortcutList: { id: ShortcutId; label: string; keys: string }[] = [
  { id: "palette", label: "Paleta de comandos", keys: "Ctrl Shift P" },
  { id: "hosts", label: "Voltar aos hosts", keys: "Ctrl Shift H" },
  { id: "newLocal", label: "Terminal local", keys: "Ctrl Shift T" },
  { id: "split", label: "Dividir o terminal", keys: "Ctrl Shift D" },
  { id: "closePane", label: "Fechar o terminal", keys: "Ctrl Shift W" },
  { id: "find", label: "Buscar no terminal", keys: "Ctrl Shift F" },
  { id: "broadcast", label: "Digitar em todos os painéis", keys: "Ctrl Shift B" },
  { id: "nextTab", label: "Próxima aba", keys: "Ctrl Tab" },
  { id: "previousTab", label: "Aba anterior", keys: "Ctrl Shift Tab" },
  { id: "zoomIn", label: "Aumentar a fonte", keys: "Ctrl +" },
  { id: "zoomOut", label: "Diminuir a fonte", keys: "Ctrl -" },
  { id: "zoomReset", label: "Fonte no tamanho padrão", keys: "Ctrl 0" },
];

const withShift: Record<string, ShortcutId> = {
  KeyP: "palette",
  KeyH: "hosts",
  KeyT: "newLocal",
  KeyD: "split",
  KeyW: "closePane",
  KeyF: "find",
  KeyB: "broadcast",
};

export function matchShortcut(ev: KeyboardEvent): ShortcutId | null {
  const mod = ev.ctrlKey || (isMac && ev.metaKey);
  if (!mod || ev.altKey) return null;
  if (ev.code === "Tab") return ev.shiftKey ? "previousTab" : "nextTab";
  if (ev.key === "+" || ev.key === "=") return "zoomIn";
  if (ev.key === "-") return "zoomOut";
  if (ev.key === "0") return "zoomReset";
  if (ev.shiftKey) return withShift[ev.code] ?? null;
  // Fora do terminal, ou com Cmd no macOS, Ctrl/Cmd+K também abre a paleta.
  if (ev.code === "KeyK" && (ev.metaKey || !inTerminal(ev))) return "palette";
  return null;
}

/** Alt+1…9 vai direto a uma aba. */
export function matchTabNumber(ev: KeyboardEvent): number | null {
  const m = ev.altKey && !ev.ctrlKey && !ev.metaKey && !isMac ? ev.code.match(/^Digit([1-9])$/) : null;
  return m ? Number(m[1]) : null;
}

const inTerminal = (ev: KeyboardEvent) => ev.target instanceof Element && !!ev.target.closest(".xterm");

export const isAppShortcut = (ev: KeyboardEvent) => matchShortcut(ev) !== null || matchTabNumber(ev) !== null;
