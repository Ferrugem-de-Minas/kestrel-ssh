import { useState } from "react";
import { errorMessage } from "../../api/errors";
import type { Snippet } from "../../api/types";
import { Icon } from "../../components/Icon";
import { sendToActiveTab } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { useSnippets } from "../../state/snippetsStore";
import { useActiveTab } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";

export function SnippetsPanel() {
  const snippets = useSnippets((s) => s.snippets);
  const tab = useActiveTab();
  const notify = useUi((s) => s.notify);
  const [editing, setEditing] = useState<Snippet | "new" | null>(null);
  const canRun = tab?.status === "connected";

  const run = async (s: Snippet, execute: boolean) => {
    try {
      await sendToActiveTab(execute ? `${s.command}\r` : s.command);
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  };

  const remove = async (s: Snippet) => {
    if (!(await dialogs.confirm("Apagar snippet", `Apagar "${s.name}"?`, { danger: true, confirmLabel: "Apagar" })))
      return;
    await useSnippets.getState().remove(s.id);
  };

  return (
    <div className="snippets">
      <button className="block" onClick={() => setEditing("new")}>
        <Icon name="plus" size={14} /> Novo snippet
      </button>
      {editing && <SnippetEditor snippet={editing === "new" ? null : editing} onDone={() => setEditing(null)} />}
      {!canRun && snippets.length > 0 && <p className="hint">Conecte uma aba para usar os snippets.</p>}
      <ul className="snippet-list">
        {snippets.map((s) => (
          <li key={s.id} className="snippet">
            <div className="snippet-head">
              <strong>{s.name}</strong>
              <span className="row-actions">
                <button className="icon-btn" onClick={() => setEditing(s)} aria-label={`Editar ${s.name}`}>
                  <Icon name="edit" size={14} />
                </button>
                <button className="icon-btn danger" onClick={() => remove(s)} aria-label={`Apagar ${s.name}`}>
                  <Icon name="trash" size={14} />
                </button>
              </span>
            </div>
            <code>
              <span className="prompt-sign">$</span>
              {s.command}
            </code>
            <div className="snippet-run">
              <button className="small" disabled={!canRun} onClick={() => run(s, false)} title="Cola no terminal sem apertar Enter">
                Colar
              </button>
              <button className="primary small" disabled={!canRun} onClick={() => run(s, true)}>
                <Icon name="play" size={12} /> Executar
              </button>
            </div>
          </li>
        ))}
        {snippets.length === 0 && !editing && (
          <li className="panel-empty">
            <Icon name="bolt" size={22} />
            <p>Guarde comandos que você usa sempre e rode com um clique.</p>
          </li>
        )}
      </ul>
    </div>
  );
}

function SnippetEditor({ snippet, onDone }: { snippet: Snippet | null; onDone: () => void }) {
  const [name, setName] = useState(snippet?.name ?? "");
  const [command, setCommand] = useState(snippet?.command ?? "");
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await useSnippets.getState().save(snippet?.id ?? null, { name, command });
      onDone();
    } catch (err) {
      setError(errorMessage(err));
    }
  };

  return (
    <form className="snippet-editor" onSubmit={submit}>
      <label className="field">
        <span>Nome</span>
        <input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
      </label>
      <label className="field">
        <span>Comando</span>
        <textarea value={command} onChange={(e) => setCommand(e.target.value)} rows={3} spellCheck={false} />
      </label>
      {error && <p className="form-error">{error}</p>}
      <div className="row-end">
        <button type="button" onClick={onDone}>
          Cancelar
        </button>
        <button className="primary" type="submit">
          Salvar
        </button>
      </div>
    </form>
  );
}
