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

function formatDate(seconds: number | null) {
  if (!seconds) return "";
  const d = new Date(seconds * 1000);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return d.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
  if (days < 7) return `há ${days} d`;
  return d.toLocaleDateString("pt-BR", { day: "2-digit", month: "short", year: days > 300 ? "2-digit" : undefined });
}

/** "/home/deploy/app" -> [["/", "/"], ["home", "/home"], ["deploy", "/home/deploy"], ["app", "/home/deploy/app"]] */
function crumbs(path: string): [string, string][] {
  const parts = path.split("/").filter(Boolean);
  return [["/", "/"], ...parts.map((p, i): [string, string] => [p, "/" + parts.slice(0, i + 1).join("/")])];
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
  const [editingPath, setEditingPath] = useState(false);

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

  if (!sessionId)
    return (
      <div className="panel-empty">
        <Icon name="folder" size={22} />
        <p>Conecte uma aba para ver os arquivos do servidor.</p>
      </div>
    );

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
      <div className="sftp-toolbar">
        <button type="button" className="icon-btn" onClick={() => load(parentOf(path))} aria-label="Pasta acima" title="Pasta acima">
          <Icon name="up" size={15} />
        </button>
        <button type="button" className="icon-btn" onClick={() => load(path)} aria-label="Atualizar" title="Atualizar">
          <Icon name="refresh" size={15} />
        </button>
        <span className="toolbar-sep" />
        <button type="button" className="icon-btn" onClick={upload} disabled={!!busy} aria-label="Enviar arquivo" title="Enviar arquivo">
          <Icon name="upload" size={15} />
        </button>
        <button type="button" className="icon-btn" onClick={mkdir} disabled={!!busy} aria-label="Nova pasta" title="Nova pasta">
          <Icon name="folderPlus" size={15} />
        </button>
      </div>

      {editingPath ? (
        <form
          className="path-bar"
          onSubmit={(e) => {
            e.preventDefault();
            setEditingPath(false);
            load(input || "/");
          }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onBlur={() => setEditingPath(false)}
            onKeyDown={(e) => e.key === "Escape" && setEditingPath(false)}
            spellCheck={false}
            aria-label="Caminho"
            autoFocus
          />
        </form>
      ) : (
        <nav className="breadcrumbs" aria-label="Caminho" onDoubleClick={() => setEditingPath(true)}>
          {crumbs(path).map(([name, full], i, all) => (
            <span key={full} className="crumb">
              {i > 0 && i < all.length && <span className="crumb-sep">/</span>}
              <button type="button" className={i === all.length - 1 ? "current" : ""} onClick={() => load(full)}>
                {i === 0 ? <Icon name="home" size={13} /> : name}
              </button>
            </span>
          ))}
          <button
            type="button"
            className="icon-btn crumb-edit"
            onClick={() => setEditingPath(true)}
            aria-label="Digitar caminho"
            title="Digitar caminho"
          >
            <Icon name="pencil" size={12} />
          </button>
        </nav>
      )}

      {busy && (
        <p className="busy">
          <span className="spinner" /> {busy}…
        </p>
      )}
      {error && <p className="form-error">{error}</p>}

      <div className="file-head">
        <span>Nome</span>
        <span>Tamanho</span>
        <span>Modificado</span>
      </div>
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
                <Icon name={e.isDir ? "folder" : "file"} size={15} />
              </span>
              <span className={`file-name ${e.name.startsWith(".") ? "hidden-file" : ""}`}>
                <span className="file-name-text">{e.name}</span>
                {e.isSymlink && <Icon name="link" size={11} />}
              </span>
              <span className="file-size">{e.isDir ? "—" : formatSize(e.size)}</span>
              <span className="file-date">{formatDate(e.modified)}</span>
            </button>
            <span className="row-actions">
              {!e.isDir && (
                <button className="icon-btn" onClick={() => download(e)} aria-label={`Baixar ${e.name}`} title="Baixar">
                  <Icon name="download" size={14} />
                </button>
              )}
              <button className="icon-btn danger" onClick={() => remove(e)} aria-label={`Apagar ${e.name}`} title="Apagar">
                <Icon name="trash" size={14} />
              </button>
            </span>
          </li>
        ))}
        {!loading && entries.length === 0 && !error && <li className="empty">Pasta vazia.</li>}
      </ul>
      {entries.length > 0 && (
        <p className="file-count">
          {entries.length} {entries.length === 1 ? "item" : "itens"}
        </p>
      )}
    </div>
  );
}
