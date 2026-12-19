import { Terminal } from "@xterm/xterm";
import { FitAddon } from "@xterm/addon-fit";
import { sessionsApi } from "../api/sessions";
import type { PtySize, SessionEvent } from "../api/types";

const theme = {
  background: "#0b1117",
  foreground: "#d8dee6",
  cursor: "#f2a65a",
  cursorAccent: "#0b1117",
  selectionBackground: "#f2a65a55",
  black: "#1b2530",
  red: "#ef6f6c",
  green: "#8fd694",
  yellow: "#f2c66d",
  blue: "#6cb6ff",
  magenta: "#c89bff",
  cyan: "#7dd3c0",
  white: "#d8dee6",
  brightBlack: "#5c6b7a",
  brightRed: "#ff8a87",
  brightGreen: "#a9e8ad",
  brightYellow: "#ffd98a",
  brightBlue: "#8cc8ff",
  brightMagenta: "#d9b6ff",
  brightCyan: "#a0e6d6",
  brightWhite: "#ffffff",
};

function decodeBase64(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * Dono de um terminal xterm.js e da sessão SSH ligada a ele.
 * Fica fora do React: o React só empresta um <div> para ele desenhar.
 */
export class TerminalSession {
  readonly term: Terminal;
  private fitAddon = new FitAddon();
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;
  private mountedResolve!: () => void;
  readonly mounted: Promise<void>;
  sessionId: string | null = null;
  onEnded: ((reason: string | null, exitStatus: number | null) => void) | null = null;

  constructor() {
    this.term = new Terminal({
      theme,
      fontFamily: '"JetBrains Mono", "Cascadia Code", "Fira Code", Menlo, Consolas, monospace',
      fontSize: 14,
      lineHeight: 1.15,
      cursorBlink: true,
      scrollback: 10000,
      allowProposedApi: false,
    });
    this.term.loadAddon(this.fitAddon);
    this.mounted = new Promise((r) => (this.mountedResolve = r));

    // Teclas digitadas vão direto para o servidor.
    this.term.onData((data) => {
      if (this.sessionId) sessionsApi.write(this.sessionId, data).catch(() => {});
    });

    // O xterm avisa quando muda de tamanho; repassamos ao PTY remoto (com debounce).
    this.term.onResize((size) => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (this.sessionId) sessionsApi.resize(this.sessionId, size).catch(() => {});
      }, 80);
    });

    // Copiar/colar estilo terminal: Ctrl+Shift+C / Ctrl+Shift+V.
    this.term.attachCustomKeyEventHandler((ev) => {
      if (ev.type !== "keydown" || !ev.ctrlKey || !ev.shiftKey) return true;
      if (ev.code === "KeyC" && this.term.hasSelection()) {
        navigator.clipboard.writeText(this.term.getSelection()).catch(() => {});
        return false;
      }
      if (ev.code === "KeyV") {
        navigator.clipboard
          .readText()
          .then((t) => t && this.term.paste(t))
          .catch(() => {});
        return false;
      }
      return true;
    });
  }

  mount(el: HTMLElement) {
    if (!this.term.element) {
      this.term.open(el);
    } else if (this.term.element.parentElement !== el) {
      el.appendChild(this.term.element);
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = new ResizeObserver(() => this.fit());
    this.resizeObserver.observe(el);
    this.fit();
    this.mountedResolve();
  }

  fit() {
    const el = this.term.element?.parentElement;
    // Elemento escondido (aba inativa) mede 0: não redimensiona.
    if (!el || el.clientWidth === 0 || el.clientHeight === 0) return;
    try {
      this.fitAddon.fit();
    } catch {
      /* ainda sem layout */
    }
  }

  size(): PtySize {
    return { cols: this.term.cols, rows: this.term.rows };
  }

  focus() {
    this.term.focus();
  }

  info(text: string) {
    this.term.write(`\x1b[38;5;245m${text}\x1b[0m\r\n`);
  }

  handleEvent = (ev: SessionEvent) => {
    if (ev.type === "data") {
      this.term.write(decodeBase64(ev.data));
    } else {
      this.sessionId = null;
      this.onEnded?.(ev.reason, ev.exitStatus);
    }
  };

  async send(text: string) {
    if (this.sessionId) await sessionsApi.write(this.sessionId, text);
  }

  async disconnect() {
    const id = this.sessionId;
    this.sessionId = null;
    if (id) await sessionsApi.close(id).catch(() => {});
  }

  dispose() {
    clearTimeout(this.resizeTimer);
    this.resizeObserver?.disconnect();
    this.term.dispose();
  }
}
