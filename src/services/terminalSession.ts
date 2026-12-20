import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal, type ITerminalOptions } from "@xterm/xterm";
import { sessionsApi } from "../api/sessions";
import type { PtySize, SessionEvent } from "../api/types";
import { decodeBase64 } from "../lib/base64";
import { isAppShortcut } from "../lib/shortcuts";
import { findTheme } from "../lib/terminalThemes";
import { findHost, inherited, useHosts } from "../state/hostsStore";
import { useHistory } from "../state/historyStore";
import { useSettings, type Settings } from "../state/settingsStore";
import { findPane, paneHostId } from "../state/tabsStore";
import { InputTracker } from "./inputTracker";
import { terminalRegistry } from "./terminalRegistry";

/** Opções visuais do xterm a partir das preferências. `themeId` é o tema próprio do host. */
export function terminalOptions(s: Settings, themeId?: string | null): ITerminalOptions {
  return {
    theme: findTheme(themeId ?? s.terminalTheme).colors,
    fontFamily: `"${s.fontFamily}", "JetBrains Mono Variable", Menlo, Consolas, monospace`,
    fontSize: s.fontSize,
    lineHeight: s.lineHeight,
    cursorStyle: s.cursorStyle,
    cursorBlink: s.cursorBlink,
    scrollback: s.scrollback,
  };
}

/** Tema do host ou do grupo dele; `null` usa o das preferências. */
export function hostTheme(hostId: string | null): string | null {
  const host = findHost(hostId);
  return host ? (host.theme ?? inherited(useHosts.getState().groups, host.group, "theme")) : null;
}

/**
 * Dono de um terminal xterm.js e da sessão ligada a ele.
 * Fica fora do React: o React só empresta um <div> para ele desenhar.
 */
export class TerminalSession {
  readonly term: Terminal;
  readonly search = new SearchAddon();
  readonly tracker: InputTracker;
  private fitAddon = new FitAddon();
  private resizeObserver: ResizeObserver | null = null;
  private resizeTimer: ReturnType<typeof setTimeout> | undefined;
  private mountedResolve!: () => void;
  private unsubscribe: () => void;
  readonly mounted: Promise<void>;
  sessionId: string | null = null;
  /** Histórico do shell remoto, para o autocompletar. */
  remoteHistory: string[] = [];
  onEnded: ((reason: string | null, exitStatus: number | null) => void) | null = null;
  /** A lista de sugestões pode consumir teclas antes do terminal. Devolve `true` se consumiu. */
  onKey: ((ev: KeyboardEvent) => boolean) | null = null;

  constructor(readonly paneId: string) {
    this.term = new Terminal({
      ...terminalOptions(useSettings.getState(), this.ownTheme()),
      fontWeight: 400,
      fontWeightBold: 700,
      cursorWidth: 2,
      allowProposedApi: false,
    });
    this.term.loadAddon(this.fitAddon);
    this.term.loadAddon(this.search);
    this.term.loadAddon(
      new WebLinksAddon((ev, url) => {
        // Ctrl/Cmd+clique, para um clique comum não abrir o navegador sem querer.
        if (ev.ctrlKey || ev.metaKey) openUrl(url).catch(() => {});
      }),
    );
    this.mounted = new Promise((r) => (this.mountedResolve = r));
    this.tracker = new InputTracker(this.term, (command) => {
      useHistory.getState().add(command, paneHostId(findPane(paneId)?.pane));
    });

    this.term.onData((data) => this.input(data));

    // O xterm avisa quando muda de tamanho; repassamos ao PTY remoto (com debounce).
    this.term.onResize((size) => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        if (this.sessionId) sessionsApi.resize(this.sessionId, size).catch(() => {});
      }, 80);
    });

    this.term.onSelectionChange(() => {
      if (useSettings.getState().copyOnSelect) this.copySelection();
    });

    this.term.attachCustomKeyEventHandler((ev) => {
      if (ev.type === "keydown" && this.onKey?.(ev)) {
        ev.preventDefault();
        return false;
      }
      // Atalhos do app sobem para a janela em vez de irem para o servidor.
      if (isAppShortcut(ev)) return false;
      if (ev.type !== "keydown" || !ev.ctrlKey || !ev.shiftKey) return true;
      if (ev.code === "KeyC" && this.term.hasSelection()) {
        this.copySelection();
        ev.preventDefault();
        return false;
      }
      if (ev.code === "KeyV") {
        this.paste();
        ev.preventDefault();
        return false;
      }
      return true;
    });

    const apply = () => this.applySettings();
    const subs = [useSettings.subscribe(apply), useHosts.subscribe(apply)];
    this.unsubscribe = () => subs.forEach((u) => u());
  }

  private ownTheme() {
    return hostTheme(paneHostId(findPane(this.paneId)?.pane));
  }

  applySettings() {
    Object.assign(this.term.options, terminalOptions(useSettings.getState(), this.ownTheme()));
    this.fit();
  }

  copySelection() {
    const text = this.term.getSelection();
    if (text) navigator.clipboard.writeText(text).catch(() => {});
  }

  paste() {
    navigator.clipboard
      .readText()
      .then((t) => t && this.term.paste(t))
      .catch(() => {});
  }

  /** Texto digitado aqui. Em modo broadcast, vai para todos os painéis da aba. */
  input(data: string) {
    const tab = findPane(this.paneId)?.tab;
    const targets = tab?.broadcast ? tab.panes.map((p) => terminalRegistry.get(p.id)) : [this];
    for (const t of targets) t?.receive(data);
  }

  private receive(data: string) {
    this.tracker.input(data);
    if (this.sessionId) sessionsApi.write(this.sessionId, data).catch(() => {});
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
    this.applySettings();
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

  async disconnect() {
    const id = this.sessionId;
    this.sessionId = null;
    if (id) await sessionsApi.close(id).catch(() => {});
  }

  dispose() {
    clearTimeout(this.resizeTimer);
    this.unsubscribe();
    this.resizeObserver?.disconnect();
    this.term.dispose();
  }
}
