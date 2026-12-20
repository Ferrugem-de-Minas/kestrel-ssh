import { tr } from "../../lib/i18n";
import { useEffect, useState, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/errors";
import { filesApi } from "../../api/files";
import type { Endpoint, FileEntry } from "../../api/types";
import { Modal } from "../../components/Modal";
import { dialogs } from "../../state/dialogsStore";
import { useUi } from "../../state/uiStore";

interface Props {
  endpoint: Endpoint;
  file: FileEntry;
  onClose: () => void;
  onSaved: () => void;
  onDownload?: () => void;
}

/** Edição rápida de arquivos de texto. Ctrl+S salva sem fechar. */
export function TextEditor({ endpoint, file, onClose, onSaved, onDownload }: Props) {
  const [saved, setSaved] = useState<string | null>(null);
  const [text, setText] = useState("");
  // A textarea só trabalha com LF; o arquivo volta com o fim de linha que tinha.
  const [crlf, setCrlf] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const dirty = saved !== null && text !== saved;

  useEffect(() => {
    filesApi.readText(endpoint, file.path).then(
      (raw) => {
        const lf = raw.replace(/\r\n/g, "\n");
        setCrlf(lf !== raw);
        setSaved(lf);
        setText(lf);
      },
      (e) => setError(errorMessage(e)),
    );
  }, [endpoint, file.path]);

  const write = async () => {
    if (!dirty || busy) return;
    setBusy(true);
    setError(null);
    try {
      await filesApi.writeText(endpoint, file.path, crlf ? text.replace(/\n/g, "\r\n") : text);
      setSaved(text);
      useUi.getState().notify(`"${file.name}" salvo.`);
      onSaved();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  const close = async () => {
    const discard = () =>
      dialogs.confirm(tr("Descartar alterações", "Discard changes"), tr(`"${file.name}" tem alterações não salvas.`, `"${file.name}" has unsaved changes.`), { danger: true, confirmLabel: tr("Descartar", "Discard") });
    if (!dirty || (await discard())) onClose();
  };

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
      e.preventDefault();
      write();
    } else if (e.key === "Tab" && !e.shiftKey) {
      e.preventDefault();
      const el = e.currentTarget;
      el.setRangeText("\t", el.selectionStart, el.selectionEnd, "end");
      setText(el.value);
    }
  };

  return (
    <Modal
      title={file.name + (dirty ? " •" : "")}
      icon="file"
      width={900}
      onClose={close}
      footer={
        <>
          {onDownload && saved === null && (
            <button
              onClick={() => {
                onClose();
                onDownload();
              }}
            >
              {tr("Baixar", "Download")}
            </button>
          )}
          <button onClick={close}>{tr("Fechar", "Close")}</button>
          <button className="primary" disabled={!dirty || busy} onClick={write}>
            {busy ? tr("Salvando…", "Saving…") : tr("Salvar", "Save")}
          </button>
        </>
      }
    >
      {error && <p className="form-error">{error}</p>}
      {saved === null && !error && <p className="none">{tr("Abrindo…", "Opening…")}</p>}
      {saved !== null && (
        <textarea
          className="text-editor"
          autoFocus
          value={text}
          spellCheck={false}
          wrap="off"
          aria-label={tr(`Conteúdo de ${file.name}`, `Contents of ${file.name}`)}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
        />
      )}
    </Modal>
  );
}
