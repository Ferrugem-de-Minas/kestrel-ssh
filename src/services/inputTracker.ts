import type { Terminal } from "@xterm/xterm";

/**
 * Acompanha a linha de comando que está sendo digitada, para sugerir e guardar
 * no histórico. Só considera o que o servidor ecoou na tela: uma senha digitada
 * num prompt sem eco nunca é sugerida nem guardada.
 */
export class InputTracker {
  /** `null` quando não dá para saber o conteúdo (setas, Tab, histórico do shell). */
  private line: string | null = "";
  private echoed = 0;

  constructor(
    private term: Terminal,
    private onCommand: (command: string) => void,
  ) {}

  /** Recebe as teclas antes de irem para o servidor. */
  input(data: string) {
    for (const ch of data.startsWith("\x1b") ? ["\x1b"] : data) {
      if (ch === "\r" || ch === "\n") {
        this.commit();
      } else if (ch === "\x7f" || ch === "\b") {
        if (this.line) this.line = this.line.slice(0, -1);
        this.echoed = Math.min(this.echoed, this.line?.length ?? 0);
      } else if (ch === "\x03" || ch === "\x15" || ch === "\x04") {
        this.reset();
      } else if (ch < " ") {
        this.line = null;
      } else if (this.line !== null) {
        this.line += ch;
      }
    }
  }

  reset() {
    this.line = "";
    this.echoed = 0;
  }

  private commit() {
    const { line, echoed } = this;
    this.reset();
    if (!line || line.trim().length < 2 || line.startsWith(" ")) return;
    if (this.term.buffer.active.type === "alternate") return;
    // As últimas teclas podem ainda não ter voltado do servidor.
    if (echoed >= 1 && echoed >= line.length - 2) this.onCommand(line.trim());
  }

  /** Chamado depois que a tela muda. Devolve o texto digitado, se estiver visível. */
  visibleLine(): string | null {
    if (!this.line || this.term.buffer.active.type === "alternate") return null;
    if (!this.textBeforeCursor().endsWith(this.line)) return null;
    this.echoed = this.line.length;
    return this.line;
  }

  /** O servidor está pedindo uma senha? (`[sudo] password for ana:`) */
  atPasswordPrompt(): boolean {
    if (this.line || this.term.buffer.active.type === "alternate") return false;
    return /(password|senha|contraseña)[^:]{0,60}:\s*$/i.test(this.textBeforeCursor());
  }

  private textBeforeCursor(): string {
    const b = this.term.buffer.active;
    let y = b.baseY + b.cursorY;
    let text = b.getLine(y)?.translateToString(false, 0, b.cursorX) ?? "";
    while (y > 0 && b.getLine(y)?.isWrapped) {
      text = (b.getLine(--y)?.translateToString(false) ?? "") + text;
    }
    return text;
  }
}
