import { tr } from "../../lib/i18n";
import { useState, type FormEvent, type ReactNode } from "react";
import { errorMessage } from "../../api/errors";
import { Icon } from "../../components/Icon";
import { useUi } from "../../state/uiStore";

interface Props {
  title: string;
  submitLabel?: string;
  /** Salva; a mensagem devolvida aparece como aviso. Erros aparecem no formulário. */
  onSubmit: () => Promise<string>;
  extra?: ReactNode;
  children: ReactNode;
}

/** Moldura dos formulários da gaveta. */
export function EditorForm({ title, submitLabel = tr("Salvar", "Save"), onSubmit, extra, children }: Props) {
  const { edit, notify } = useUi();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      notify(await onSubmit());
      edit(null);
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <aside className="drawer" aria-label={title} onKeyDown={(e) => e.key === "Escape" && edit(null)}>
      <header className="drawer-header">
        <h2>{title}</h2>
        {extra}
        <button type="button" className="icon-btn" onClick={() => edit(null)} aria-label={tr("Fechar", "Close")}>
          <Icon name="x" size={15} />
        </button>
      </header>
      <form className="drawer-form" onSubmit={submit}>
        <div className="drawer-body stack">{children}</div>
        <footer className="drawer-footer">
          {error && <p className="form-error">{error}</p>}
          <div className="row end">
            <button type="button" onClick={() => edit(null)}>
              {tr("Cancelar", "Cancel")}
            </button>
            <button className="primary" type="submit" disabled={busy}>
              {busy ? tr("Aguarde…", "Please wait…") : submitLabel}
            </button>
          </div>
        </footer>
      </form>
    </aside>
  );
}
