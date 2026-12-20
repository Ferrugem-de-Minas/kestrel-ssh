import { tr } from "../../lib/i18n";
import { open } from "@tauri-apps/plugin-dialog";
import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent, type MouseEvent } from "react";
import { errorMessage } from "../../api/errors";
import { filesApi } from "../../api/files";
import type { Endpoint, FileEntry } from "../../api/types";
import { Icon } from "../../components/Icon";
import { openMenu, type MenuItem } from "../../components/Menu";
import { baseName, formatDate, formatMode, formatSize, joinPath, parentPath, plural } from "../../lib/format";
import { dialogs } from "../../state/dialogsStore";
import { useSettings } from "../../state/settingsStore";
import { transfer } from "../../state/transfersStore";
import { useUi } from "../../state/uiStore";
import { confirmOverwrite } from "./confirmOverwrite";
import { PathBar } from "./PathBar";
import { TextEditor } from "./TextEditor";

export interface DropRequest {
  from: string;
  paths: string[];
  dest: string;
}

interface Props {
  endpoint: Endpoint;
  name: string;
  /** Versão estreita, ao lado do terminal. */
  compact?: boolean;
  /** Muda quando algo chega de fora, para recarregar. */
  version?: number;
  side?: "left" | "right";
  onPath?: (path: string) => void;
  /** Copiar para o outro lado. */
  onSend?: (paths: string[]) => void;
  onDropFiles?: (d: DropRequest) => void;
}

type SortKey = "name" | "size" | "modified";
const dragType = "application/x-kestrel-files";
const here = { endpoint: null, name: tr("Este computador", "This computer") };

export function FilePane({ endpoint, name, compact, version = 0, side, onPath, onSend, onDropFiles }: Props) {
  const { showHiddenFiles, set } = useSettings();
  const notify = useUi((s) => s.notify);
  const [path, setPath] = useState("");
  const [entries, setEntries] = useState<FileEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [sort, setSort] = useState<{ key: SortKey; down: boolean }>({ key: "name", down: false });
  const [filter, setFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<FileEntry | null>(null);
  const [dropOn, setDropOn] = useState<string | null>(null);
  const anchor = useRef<string | null>(null);
  const request = useRef(0);
  const shownPath = useRef("");
  const reportPath = useRef(onPath);
  reportPath.current = onPath;

  const load = useCallback(
    async (p: string) => {
      const id = ++request.current;
      setLoading(true);
      try {
        const list = await filesApi.list(endpoint, p);
        // Uma pasta clicada depois pode responder antes.
        if (id !== request.current) return;
        if (shownPath.current !== p) {
          shownPath.current = p;
          setFilter("");
          setSelected([]);
          setPath(p);
          reportPath.current?.(p);
        }
        setEntries(list);
        setError(null);
      } catch (e) {
        if (id === request.current) setError(errorMessage(e));
      } finally {
        if (id === request.current) setLoading(false);
      }
    },
    [endpoint],
  );

  useEffect(() => {
    filesApi.home(endpoint).then(load, (e) => {
      setError(errorMessage(e));
      setLoading(false);
    });
  }, [endpoint, load]);

  useEffect(() => {
    if (version) load(shownPath.current);
  }, [version, load]);

  const visible = useMemo(() => {
    const q = filter.toLowerCase();
    const compare = (a: FileEntry, b: FileEntry) =>
      sort.key === "name" ? a.name.localeCompare(b.name, undefined, { numeric: true }) : (a[sort.key] ?? 0) - (b[sort.key] ?? 0);
    return entries
      .filter((e) => (showHiddenFiles || !e.name.startsWith(".")) && e.name.toLowerCase().includes(q))
      .sort((a, b) => Number(b.isDir) - Number(a.isDir) || (sort.down ? -1 : 1) * compare(a, b));
  }, [entries, filter, sort, showHiddenFiles]);
  const hiddenCount = filter ? 0 : entries.length - visible.length;
  /** Uma ação num item fora da seleção vale só para ele. */
  const targets = (f: FileEntry) => (selected.includes(f.path) ? selected : [f.path]);

  const run = async (fn: () => Promise<unknown>, success?: string) => {
    try {
      await fn();
      if (success) notify(success);
    } catch (e) {
      notify(errorMessage(e), "error");
    }
    await load(path);
  };

  const select = (e: MouseEvent, f: FileEntry) => {
    if (e.shiftKey && anchor.current) {
      const names = visible.map((x) => x.path);
      const [a, b] = [names.indexOf(anchor.current), names.indexOf(f.path)].sort((x, y) => x - y);
      return setSelected(names.slice(Math.max(0, a), b + 1));
    }
    anchor.current = f.path;
    if (!e.ctrlKey && !e.metaKey) return setSelected([f.path]);
    setSelected(selected.includes(f.path) ? selected.filter((p) => p !== f.path) : [...selected, f.path]);
  };

  const openEntry = (f: FileEntry) => (f.isDir ? load(f.path) : setEditing(f));

  const newFolder = async () => {
    const n = await dialogs.askText(tr("Nova pasta", "New folder"), tr("Nome", "Name"));
    if (n) run(() => filesApi.mkdir(endpoint, joinPath(path, n)));
  };
  const newFile = async () => {
    const n = await dialogs.askText(tr("Novo arquivo", "New file"), tr("Nome", "Name"));
    if (!n) return;
    // Criar por cima zeraria o arquivo que já existe.
    if (entries.some((e) => e.name === n)) return notify(tr(`"${n}" já existe nesta pasta.`, `"${n}" already exists in this folder.`), "error");
    run(() => filesApi.writeText(endpoint, joinPath(path, n), ""));
  };
  const rename = async (f: FileEntry) => {
    const n = await dialogs.askText(tr("Renomear", "Rename"), tr("Novo nome", "New name"), f.name);
    if (n && n !== f.name) run(() => filesApi.rename(endpoint, f.path, joinPath(path, n)));
  };
  const chmod = async (f: FileEntry) => {
    const current = ((f.permissions ?? 0) & 0o777).toString(8).padStart(3, "0");
    const r = await dialogs.askText(tr(`Permissões de ${f.name}`, `Permissions for ${f.name}`), tr(`Em octal (agora ${formatMode(f.permissions)})`, `In octal (currently ${formatMode(f.permissions)})`), current);
    if (!r) return;
    if (!/^[0-7]{3,4}$/.test(r)) return notify(tr("Use três ou quatro dígitos de 0 a 7, como 644.", "Use three or four digits from 0 to 7, such as 644."), "error");
    run(() => filesApi.chmod(endpoint, f.path, parseInt(r, 8)));
  };
  const remove = async (files: string[]) => {
    const what = files.length === 1 ? `"${baseName(files[0])}"` : plural(files.length, "item", tr("itens", "items"));
    const message = tr(`Apagar ${what}? Pastas são apagadas com tudo o que há dentro. Não dá para desfazer.`, `Delete ${what}? Folders are deleted with everything inside them. This can't be undone.`);
    if (!(await dialogs.confirm(tr(`Apagar em ${name}`, `Delete on ${name}`), message, { danger: true, confirmLabel: tr("Apagar", "Delete") }))) return;
    setSelected([]);
    await run(async () => {
      for (const f of files) await filesApi.remove(endpoint, f);
    });
  };

  /** Para uma pasta deste computador, sem precisar do outro lado. */
  const download = async (files: string[]) => {
    const dir = await open({ directory: true, multiple: false, title: tr("Baixar para", "Download to") });
    if (typeof dir !== "string") return;
    const dest = dir.replace(/\\/g, "/");
    if (await confirmOverwrite(null, dest, files)) await transfer({ endpoint, name }, files, here, dest);
  };
  const upload = async (directory: boolean) => {
    const picked = await open({ multiple: true, directory, title: directory ? tr("Enviar pastas", "Upload folders") : tr("Enviar arquivos", "Upload files") });
    const files = (picked ?? []).map((p) => p.replace(/\\/g, "/"));
    if (!files.length || !(await confirmOverwrite(endpoint, path, files))) return;
    await transfer(here, files, { endpoint, name }, path);
    await load(path);
  };

  const fileMenu = (f: FileEntry): MenuItem[] => {
    const files = targets(f);
    setSelected(files);
    const many = files.length > 1;
    return [
      { label: f.isDir ? tr("Abrir", "Open") : tr("Editar", "Edit"), icon: f.isDir ? "folder" : "edit", disabled: many, onSelect: () => openEntry(f) },
      ...(onSend ? [{ label: tr("Copiar para o outro lado", "Copy to the other side"), icon: "tunnel" as const, onSelect: () => onSend(files) }] : []),
      ...(endpoint ? [{ label: tr("Baixar para…", "Download to…"), icon: "download" as const, onSelect: () => download(files) }] : []),
      "separator",
      { label: tr("Renomear…", "Rename…"), disabled: many, onSelect: () => rename(f) },
      { label: tr("Permissões…", "Permissions…"), disabled: many || f.permissions == null, onSelect: () => chmod(f) },
      { label: tr("Copiar caminho", "Copy path"), icon: "copy", onSelect: () => void navigator.clipboard.writeText(files.join("\n")) },
      "separator",
      { label: tr("Apagar", "Delete"), icon: "trash", danger: true, onSelect: () => remove(files) },
    ];
  };
  const folderMenu = (): MenuItem[] => [
    { label: tr("Nova pasta…", "New folder…"), icon: "folderPlus", onSelect: newFolder },
    { label: tr("Novo arquivo…", "New file…"), icon: "file", onSelect: newFile },
    ...(endpoint
      ? [
          { label: tr("Enviar arquivos…", "Upload files…"), icon: "upload" as const, onSelect: () => upload(false) },
          { label: tr("Enviar pastas…", "Upload folders…"), icon: "upload" as const, onSelect: () => upload(true) },
        ]
      : []),
    "separator",
    {
      label: showHiddenFiles ? tr("Esconder arquivos ocultos", "Hide hidden files") : tr("Mostrar arquivos ocultos", "Show hidden files"),
      icon: "eye",
      onSelect: () => set({ showHiddenFiles: !showHiddenFiles }),
    },
    { label: tr("Atualizar", "Refresh"), icon: "refresh", onSelect: () => load(path) },
  ];

  const onDragStart = (e: DragEvent, f: FileEntry) => {
    const paths = targets(f);
    setSelected(paths);
    e.dataTransfer.setData(dragType, JSON.stringify({ from: side, paths }));
    e.dataTransfer.effectAllowed = "copy";
  };
  const dropTarget = (dest: string) =>
    onDropFiles && {
      onDragOver: (e: DragEvent) => {
        if (!e.dataTransfer.types.includes(dragType)) return;
        e.preventDefault();
        e.stopPropagation();
        setDropOn(dest);
      },
      onDragLeave: () => setDropOn(null),
      onDrop: (e: DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDropOn(null);
        const data = e.dataTransfer.getData(dragType);
        if (data) onDropFiles({ ...JSON.parse(data), dest });
      },
    };

  const header = (key: SortKey, label: string) => (
    <button aria-pressed={sort.key === key} onClick={() => setSort({ key, down: sort.key === key ? !sort.down : key !== "name" })}>
      {label}
      {sort.key === key && <span aria-hidden="true">{sort.down ? "↓" : "↑"}</span>}
    </button>
  );

  return (
    <div className={`file-pane ${compact ? "compact" : ""}`}>
      <div className="file-toolbar">
        <button className="icon-btn" aria-label={tr("Pasta acima", "Parent folder")} title={tr("Pasta acima", "Parent folder")} onClick={() => load(parentPath(path))}>
          <Icon name="up" size={15} />
        </button>
        <PathBar path={path} onGo={load} />
        {onSend && (
          <button className="small" disabled={selected.length === 0} onClick={() => onSend(selected)} title={tr("Copiar a seleção para o outro lado", "Copy the selection to the other side")}>
            {side === "right" && <Icon name="arrowLeft" size={14} />}
            {tr("Copiar", "Copy")}
            {side === "left" && <Icon name="arrowRight" size={14} />}
          </button>
        )}
        {endpoint && (
          <button className="icon-btn" aria-label={tr("Enviar arquivos", "Upload files")} title={tr("Enviar arquivos", "Upload files")} onClick={() => upload(false)}>
            <Icon name="upload" size={15} />
          </button>
        )}
        <button className="icon-btn" aria-label={tr("Mais ações", "More actions")} title={tr("Mais ações", "More actions")} onClick={(e) => openMenu(e, folderMenu())}>
          <Icon name="more" size={16} />
        </button>
      </div>
      <input
        className="file-filter"
        value={filter}
        placeholder={tr("Filtrar nesta pasta", "Filter in this folder")}
        aria-label={tr("Filtrar nesta pasta", "Filter in this folder")}
        onChange={(e) => setFilter(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && setFilter("")}
      />
      {error && <p className="form-error">{error}</p>}

      <div className="file-head">
        {header("name", tr("Nome", "Name"))}
        {header("size", tr("Tamanho", "Size"))}
        {header("modified", tr("Modificado", "Modified"))}
      </div>
      <ul
        className={`file-list ${loading ? "loading" : ""} ${dropOn === path ? "drop" : ""}`}
        role="listbox"
        aria-multiselectable="true"
        aria-label={tr(`Arquivos em ${path}`, `Files in ${path}`)}
        onClick={(e) => e.target === e.currentTarget && setSelected([])}
        onContextMenu={(e) => openMenu(e, folderMenu())}
        {...dropTarget(path)}
      >
        {visible.map((f) => (
          <li
            key={f.path}
            role="option"
            tabIndex={0}
            aria-selected={selected.includes(f.path)}
            className={`file-row ${dropOn === f.path ? "drop" : ""}`}
            draggable={!!side}
            onDragStart={(e) => onDragStart(e, f)}
            {...(f.isDir ? dropTarget(f.path) : undefined)}
            onClick={(e) => select(e, f)}
            onDoubleClick={() => openEntry(f)}
            onKeyDown={(e) => {
              if (e.key === "Enter") openEntry(f);
              if (e.key === "Delete") remove(targets(f));
              if (e.key === "F2") rename(f);
              if (e.key === "Backspace") load(parentPath(path));
            }}
            onContextMenu={(e) => openMenu(e, fileMenu(f))}
          >
            <span className={`file-name ${f.isDir ? "dir" : ""}`}>
              <Icon name={f.isDir ? "folder" : "file"} size={15} filled={f.isDir} />
              <span>{f.name}</span>
              {f.isSymlink && <Icon name="link" size={11} />}
            </span>
            <span className="file-size">{f.isDir ? "" : formatSize(f.size)}</span>
            <span className="file-modified">{formatDate(f.modified)}</span>
          </li>
        ))}
        {!loading && !error && visible.length === 0 && <li className="none">{filter ? tr("Nada com esse nome.", "Nothing with that name.") : tr("Pasta vazia.", "Empty folder.")}</li>}
      </ul>
      <footer className="file-foot">
        {selected.length ? tr(`${selected.length} de ${visible.length} selecionados`, `${selected.length} of ${visible.length} selected`) : plural(visible.length, "item", tr("itens", "items"))}
        {hiddenCount > 0 && ` · ${plural(hiddenCount, tr("oculto", "hidden"), tr("ocultos", "hidden"))}`}
      </footer>
      {editing && (
        <TextEditor
          endpoint={endpoint}
          file={editing}
          onClose={() => setEditing(null)}
          onSaved={() => load(path)}
          onDownload={endpoint ? () => download([editing.path]) : undefined}
        />
      )}
    </div>
  );
}
