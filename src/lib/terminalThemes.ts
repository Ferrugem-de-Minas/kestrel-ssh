import { tr } from "./i18n";
import type { ITheme } from "@xterm/xterm";

export interface TerminalTheme {
  id: string;
  name: string;
  light?: boolean;
  colors: ITheme;
}

const names = ["black", "red", "green", "yellow", "blue", "magenta", "cyan", "white"] as const;

/** `ansi`: as 8 cores normais e as 8 vivas, na ordem do terminal. */
function theme(id: string, name: string, bg: string, fg: string, cursor: string, ansi: string, light = false): TerminalTheme {
  const c = ansi.split(" ").map((x) => `#${x}`);
  const colors: Record<string, string> = {
    background: bg,
    foreground: fg,
    cursor,
    cursorAccent: bg,
    selectionBackground: `${cursor}${light ? "33" : "45"}`,
  };
  names.forEach((n, i) => {
    colors[n] = c[i];
    colors[`bright${n[0].toUpperCase()}${n.slice(1)}`] = c[i + 8];
  });
  return { id, name, light, colors };
}

export const terminalThemes: TerminalTheme[] = [
  theme("kestrel", "Kestrel", "#151312", "#ece6df", "#f0895b", "2b2724 ef7a6d 9cc98a f0bd5e 86aee0 cf9bd6 7cc4b8 d8d0c7 766d65 ff998d b6dfa5 ffd684 a6c8f2 e3b6e9 9eddd2 fffaf3"),
  theme("kestrel-claro", tr("Kestrel claro", "Kestrel light"), "#fbf9f6", "#2a2420", "#b9532f", "2a2420 b3362b 3f7a35 8f6200 2c62a8 8b3f93 1d7268 80766d 6b6159 c94a3d 4c8f41 a87508 3b76c2 a352ab 278a7e 4a423c", true),
  theme("dracula", "Dracula", "#282a36", "#f8f8f2", "#ff79c6", "21222c ff5555 50fa7b f1fa8c bd93f9 ff79c6 8be9fd f8f8f2 6272a4 ff6e6e 69ff94 ffffa5 d6acff ff92df a4ffff ffffff"),
  theme("nord", "Nord", "#2e3440", "#d8dee9", "#88c0d0", "3b4252 bf616a a3be8c ebcb8b 81a1c1 b48ead 88c0d0 e5e9f0 616e88 bf616a a3be8c ebcb8b 81a1c1 b48ead 8fbcbb eceff4"),
  theme("one-dark", "One Dark", "#282c34", "#abb2bf", "#61afef", "3f4451 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 abb2bf 5c6370 e06c75 98c379 e5c07b 61afef c678dd 56b6c2 ffffff"),
  theme("tokyo-night", "Tokyo Night", "#1a1b26", "#c0caf5", "#7aa2f7", "15161e f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff a9b1d6 565f89 f7768e 9ece6a e0af68 7aa2f7 bb9af7 7dcfff c0caf5"),
  theme("catppuccin", "Catppuccin Mocha", "#1e1e2e", "#cdd6f4", "#f5e0dc", "45475a f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 bac2de 6c7086 f38ba8 a6e3a1 f9e2af 89b4fa f5c2e7 94e2d5 a6adc8"),
  theme("gruvbox", "Gruvbox", "#282828", "#ebdbb2", "#fe8019", "3c3836 cc241d 98971a d79921 458588 b16286 689d6a a89984 928374 fb4934 b8bb26 fabd2f 83a598 d3869b 8ec07c ebdbb2"),
  theme("monokai", "Monokai", "#272822", "#f8f8f2", "#f92672", "3e3d32 f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f8f8f2 75715e f92672 a6e22e f4bf75 66d9ef ae81ff a1efe4 f9f8f5"),
  theme("solarized", tr("Solarized escuro", "Solarized dark"), "#002b36", "#93a1a1", "#b58900", "073642 dc322f 859900 b58900 268bd2 d33682 2aa198 eee8d5 586e75 cb4b16 859900 b58900 839496 6c71c4 93a1a1 fdf6e3"),
  theme("solarized-claro", tr("Solarized claro", "Solarized light"), "#fdf6e3", "#586e75", "#cb4b16", "073642 dc322f 718300 a57800 268bd2 d33682 2aa198 93a1a1 657b83 cb4b16 586e75 657b83 839496 6c71c4 586e75 002b36", true),
  theme("github-claro", tr("GitHub claro", "GitHub light"), "#ffffff", "#24292f", "#0969da", "24292f cf222e 116329 7d4e00 0969da 8250df 1b7c83 6e7781 57606a a40e26 1a7f37 633c01 218bff a475f9 3192aa 424a53", true),
];

export function findTheme(id: string | null | undefined): TerminalTheme {
  return terminalThemes.find((t) => t.id === id) ?? terminalThemes[0];
}
