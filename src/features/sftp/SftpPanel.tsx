import { open, save } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useState } from "react";
import { errorMessage } from "../../api/errors";
import { sftpApi } from "../../api/sftp";
import type { RemoteEntry } from "../../api/types";
import { Icon } from "../../components/Icon";
import { dialogs } from "../../state/dialogsStore";
import { useActiveTab } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";

function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

function parentOf(path: string) {
  if (path === "/" || !path.includes("/")) return "/";
  const p = path.replace(/\/+$/, "").split("/").slice(0, -1).join("/");
  return p || "/";
}

function baseName(path: string) {
  return path.split(/[\\/]/).pop() || path;
}

/** Navegador de arquivos remoto da aba ativa, usando a mesma conexão SSH. */
export function SftpPanel() {
  const tab = useActiveTab();
  const sessionId = tab?.status === "connected" ? tab.sessionId : null;
  const notify = useUi((s) => s.notify);
  const [path, setPath] = useState<string>("");
  const [input, setInput] = useState("");
  const [entries, setEntries] = useState<RemoteEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    async (p: string) => {
      if (!sessionId) return;
      setLoading(true);
      setError(null);
      try {
        const list = await sftpApi.list(sessionId, p);
        setEntries(list);
        setPath(p);
        setInput(p);
      } catch (e) {
        setError(errorMessage(e));
      } finally {
        setLoading(false);
      }
    },
    [sessionId],
  );

  // Ao trocar de aba, começa na pasta home do usuário remoto.
  useEffect(() => {
    setEntries([]);
    setPath("");
    if (!sessionId) return;
    sftpApi
      .home(sessionId)
      .then(load)
      .catch((e) => setError(errorMessage(e)));
  }, [sessionId, load]);

  if (!sessionId) return <p className="empty">Conecte uma aba para ver os arquivos remotos.</p>;

  const run = async (label: string, fn: () => Promise<unknown>, success?: string) => {
    setBusy(label);
    try {
      await fn();
      if (success) notify(success);
      await load(path);
    } catch (e) {
      notify(errorMessage(e), "error");
    } finally {
      setBusy(null);
    }
  };

  const download = async (entry: RemoteEntry) => {
    const local = await save({ defaultPath: entry.name, title: `Salvar ${entry.name}` });
    if (!local) return;
    run(`Baixando ${entry.name}`, () => sftpApi.download(sessionId, entry.path, local), `${entry.name} baixado.`);
  };

  const upload = async () => {
    const local = await open({ multiple: false, directory: false, title: "Enviar arquivo" });
    if (typeof local !== "string") return;
    const name = baseName(local);
    const remote = path.endsWith("/") ? path + name : `${path}/${name}`;
    run(`Enviando ${name}`, () => sftpApi.upload(sessionId, local, remote), `${name} enviado.`);
  };

  const mkdir = async () => {
    const name = await dialogs.askText("Nova pasta", "Nome da pasta");
    if (!name) return;
    const remote = path.endsWith("/") ? path + name : `${path}/${name}`;
    run("Criando pasta", () => sftpApi.mkdir(sessionId, remote));
  };

  const remove = async (entry: RemoteEntry) => {
    const ok = await dialogs.confirm(
      "Apagar no servidor",
      `Apagar ${entry.isDir ? "a pasta" : "o arquivo"} "${entry.name}"? Não dá para desfazer.`,
      { danger: true, confirmLabel: "Apagar" },
    );
    if (!ok) return;
    run("Apagando", () => sftpApi.remove(sessionId, entry.path, entry.isDir), `"${entry.name}" apagado.`);
  };

  return (
    <div className="sftp">
      <form
        className="path-bar"
        onSubmit={(e) => {
          e.preventDefault();
          load(input || "/");
        }}
      >
        <button type="button" className="icon-btn" onClick={() => load(parentOf(path))} aria-label="Pasta acima">
          <Icon name="up" size={14} />
        </button>
        <input value={input} onChange={(e) => setInput(e.target.value)} spellCheck={false} aria-label="Caminho" />
        <button type="button" className="icon-btn" onClick={() => load(path)} aria-label="Atualizar">
          <Icon name="refresh" size={14} />
        </button>
      </form>
      <div className="sftp-actions">
        <button onClick={upload} disabled={!!busy}>
          <Icon name="upload" size={14} /> Enviar
        </button>
        <button onClick={mkdir} disabled={!!busy}>
          <Icon name="folderPlus" size={14} /> Pasta
        </button>
      </div>
      {busy && <p className="hint">{busy}…</p>}
      {error && <p className="form-error">{error}</p>}
      <ul className={`file-list ${loading ? "loading" : ""}`}>
        {entries.map((e) => (
          <li key={e.path} className="file-row">
            <button
              className="file-main"
              onDoubleClick={() => (e.isDir ? load(e.path) : download(e))}
              onKeyDown={(k) => k.key === "Enter" && (e.isDir ? load(e.path) : download(e))}
              title={e.isDir ? "Duplo clique para abrir" : "Duplo clique para baixar"}
            >
              <span className={e.isDir ? "file-icon dir" : "file-icon"}>
                <Icon name={e.isDir ? "folder" : "file"} size={14} />
              </span>
              <span className="file-name">{e.name}</span>
              <span className="file-size">{e.isDir ? "" : formatSize(e.size)}</span>
            </button>
            <span className="row-actions">
              {!e.isDir && (
                <button className="icon-btn" onClick={() => download(e)} aria-label={`Baixar ${e.name}`}>
                  <Icon name="download" size={14} />
                </button>
              )}
              <button className="icon-btn danger" onClick={() => remove(e)} aria-label={`Apagar ${e.name}`}>
                <Icon name="trash" size={14} />
              </button>
            </span>
          </li>
        ))}
        {!loading && entries.length === 0 && !error && <li className="empty">Pasta vazia.</li>}
      </ul>
    </div>
  );
}
