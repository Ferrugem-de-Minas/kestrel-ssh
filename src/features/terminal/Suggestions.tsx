import { tr } from "../../lib/i18n";
import { useCallback, useEffect, useRef, useState } from "react";
import { sessionsApi } from "../../api/sessions";
import { Icon, type IconName } from "../../components/Icon";
import { hasSavedPassword } from "../../services/connectFlow";
import { suggest, type Suggestion } from "../../services/suggestions";
import type { TerminalSession } from "../../services/terminalSession";
import { useHistory } from "../../state/historyStore";
import { useSnippets } from "../../state/vaultStores";

const icons: Record<Suggestion["kind"], IconName> = { history: "clock", snippet: "bolt", command: "terminal", password: "lock" };
const WIDTH = 380;

interface State {
  line: string;
  items: Suggestion[];
  /** `null`: a lista só aparece; as teclas continuam indo para o terminal. */
  index: number | null;
  left: number;
  top?: number;
  bottom?: number;
}

/** Onde abrir a lista: embaixo do que foi digitado, ou em cima na metade de baixo da tela. */
function position({ term }: TerminalSession, typed: number): Pick<State, "left" | "top" | "bottom"> | null {
  const screen = term.element?.querySelector(".xterm-screen")?.getBoundingClientRect();
  const box = term.element?.closest(".pane-terminal")?.getBoundingClientRect();
  if (!screen || !box) return null;
  const { cursorX, cursorY } = term.buffer.active;
  const row = screen.height / term.rows;
  const x = screen.left - box.left + (cursorX - typed) * (screen.width / term.cols);
  const left = Math.max(8, Math.min(x, box.width - WIDTH - 8));
  const cursorTop = screen.top + cursorY * row;
  if (cursorY > term.rows / 2) return { left, bottom: box.bottom - cursorTop + 4 };
  return { left, top: cursorTop - box.top + row + 4 };
}

/** Lista junto ao cursor. ↓ entra nela, Enter ou Tab aceita, Esc fecha. */
export function Suggestions({ session, hostId }: { session: TerminalSession; hostId: string | null }) {
  const [state, setState] = useState<State | null>(null);
  const current = useRef(state);
  current.current = state;
  /** Linha em que o usuário apertou Esc: não insiste até ela mudar. */
  const dismissed = useRef<string | null>(null);

  const accept = useCallback(
    (s: Suggestion, line: string) => {
      setState(null);
      if (s.kind === "password") {
        if (session.sessionId) sessionsApi.sendSavedPassword(session.sessionId).catch(() => {});
      } else {
        const typed = line.trimStart();
        // Completa o que falta; se o texto não continua a linha, apaga e reescreve.
        session.input(s.text.startsWith(typed) ? s.text.slice(typed.length) : "\x7f".repeat(typed.length) + s.text);
      }
      session.focus();
    },
    [session],
  );

  useEffect(() => {
    const refresh = () => {
      const line = session.tracker.visibleLine();
      let items: Suggestion[] = [];
      if (line) {
        items = suggest(line, hostId, useHistory.getState().items, session.remoteHistory, useSnippets.getState().snippets);
      } else if (session.tracker.atPasswordPrompt() && hasSavedPassword(hostId)) {
        items = [{ kind: "password", text: tr("Digitar a senha guardada deste host", "Type this host's saved password") }];
      }
      const key = line ?? "";
      if (dismissed.current !== key) dismissed.current = null;
      const place = items.length > 0 && dismissed.current === null ? position(session, key.length) : null;
      setState((old) => place && { ...place, items, line: key, index: old?.line === key ? old.index : null });
    };
    const subs = [
      session.term.onWriteParsed(refresh),
      // Começou a digitar a senha à mão: não há eco, então a tela não muda sozinha.
      session.term.onData(() => setState((s) => (s?.items[0]?.kind === "password" ? null : s))),
    ];

    session.onKey = (ev) => {
      const s = current.current;
      if (!s || ev.ctrlKey || ev.altKey || ev.metaKey) return false;
      if (ev.key === "ArrowDown") {
        setState({ ...s, index: s.index === null ? 0 : (s.index + 1) % s.items.length });
      } else if (ev.key === "Escape") {
        dismissed.current = s.line;
        setState(null);
      } else if (s.index === null) {
        return false;
      } else if (ev.key === "ArrowUp") {
        setState({ ...s, index: s.index === 0 ? null : s.index - 1 });
      } else if (ev.key === "Enter" || ev.key === "Tab") {
        accept(s.items[s.index], s.line);
      } else {
        return false;
      }
      return true;
    };
    return () => {
      subs.forEach((s) => s.dispose());
      session.onKey = null;
    };
  }, [session, hostId, accept]);

  if (!state) return null;
  const { left, top, bottom } = state;
  return (
    <div className="suggestions" style={{ left, top, bottom, maxWidth: WIDTH }} role="listbox" aria-label={tr("Sugestões", "Suggestions")}>
      {state.items.map((s, i) => (
        <button
          key={s.kind + s.text}
          role="option"
          aria-selected={i === state.index}
          tabIndex={-1}
          // O foco não pode sair do terminal.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => accept(s, state.line)}
        >
          <Icon name={icons[s.kind]} size={13} />
          <span className="suggestion-text">{s.text}</span>
          {s.detail && <small>{s.detail}</small>}
        </button>
      ))}
      <div className="suggestions-hint">
        <kbd>↓</kbd>{tr(" escolher ", " choose ")}<kbd>Enter</kbd>{tr(" usar ", " use ")}<kbd>Esc</kbd>{tr(" fechar", " close")}
      </div>
    </div>
  );
}
