import { tr } from "../../lib/i18n";
import { useState } from "react";
import { create } from "zustand";
import { Icon } from "../../components/Icon";
import { terminalRegistry } from "../../services/terminalRegistry";

const useSearch = create<{ paneId: string | null }>(() => ({ paneId: null }));

export const openTerminalSearch = (paneId: string) => useSearch.setState({ paneId });

/** Barra de busca no canto do painel. */
export function TerminalSearch({ paneId }: { paneId: string }) {
  const open = useSearch((s) => s.paneId === paneId);
  return open ? <SearchBar paneId={paneId} /> : null;
}

function SearchBar({ paneId }: { paneId: string }) {
  const [text, setText] = useState("");
  const [missing, setMissing] = useState(false);
  const session = terminalRegistry.get(paneId);

  const find = (query: string, backwards: boolean) => {
    if (!query || !session) return setMissing(false);
    setMissing(!(backwards ? session.search.findPrevious(query) : session.search.findNext(query)));
  };
  const close = () => {
    session?.term.clearSelection();
    useSearch.setState({ paneId: null });
    session?.focus();
  };

  return (
    <div className="terminal-search" role="search">
      <input
        autoFocus
        value={text}
        placeholder={tr("Buscar no terminal", "Search in the terminal")}
        aria-label={tr("Buscar no terminal", "Search in the terminal")}
        aria-invalid={missing}
        onChange={(e) => {
          setText(e.target.value);
          find(e.target.value, true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") close();
          if (e.key === "Enter") find(text, !e.shiftKey);
        }}
      />
      <button className="icon-btn" aria-label={tr("Anterior", "Previous")} title={tr("Anterior (Enter)", "Previous (Enter)")} onClick={() => find(text, true)}>
        <Icon name="up" size={14} />
      </button>
      <button className="icon-btn" aria-label={tr("Próximo", "Next")} title={tr("Próximo (Shift Enter)", "Next (Shift Enter)")} onClick={() => find(text, false)}>
        <Icon name="down" size={14} />
      </button>
      <button className="icon-btn" aria-label={tr("Fechar busca", "Close search")} onClick={close}>
        <Icon name="x" size={14} />
      </button>
    </div>
  );
}
