import { filesApi } from "../api/files";
import type { Endpoint } from "../api/types";
import { baseName, formatMode, joinPath, parentPath } from "../lib/format";
import { tr } from "../lib/i18n";
import { transfer, useTransfers } from "../state/transfersStore";
import { absolute, HIDDEN, hideText, restore, type Args, type Call, type Handler } from "./bridge";
import { hostOf, withHost } from "./common";

interface Place {
  endpoint: Endpoint;
  name: string;
}

/** Sem `host`, é este computador. */
function at<T>(host: string | undefined, call: Call, work: (p: Place) => Promise<T>): Promise<T> {
  if (!host) return work({ endpoint: null, name: tr("Este computador", "This computer") });
  const h = hostOf(host);
  return withHost(h, call, (endpoint) => work({ endpoint, name: h.label }));
}

const list = (p: Place, dir: string) => filesApi.list(p.endpoint, dir);
const entry = async (p: Place, path: string) => (await list(p, parentPath(path))).find((e) => e.name === baseName(path));

function clean(path: string) {
  absolute(path);
  const p = path.length > 1 ? path.replace(/\/+$/, "") : path;
  if (p === "" || p === "/") throw new Error("this cannot be done to the root folder");
  return p;
}

export const fileTools: Record<string, Handler> = {
  list_files: (a, call) =>
    at(a.host, call, async (p) => {
      const dir = a.path ? absolute(a.path) : await filesApi.home(p.endpoint);
      const all = await list(p, dir);
      const shown = all.filter((e) => a.hidden || !e.name.startsWith("."));
      const lines = shown.map(
        (e) => `${e.isDir ? "d" : e.isSymlink ? "l" : "-"}${formatMode(e.permissions)} ${e.isDir ? "-" : e.size} ${e.modified ? new Date(e.modified * 1000).toISOString().slice(0, 16) : "-"} ${e.name}${e.isDir ? "/" : ""}`,
      );
      const hidden = all.length - shown.length;
      return `${dir}\n${lines.join("\n") || "(empty)"}${hidden ? `\n${hidden} hidden item(s) not shown` : ""}`;
    }),

  read_file: (a, call) => at(a.host, call, async (p) => hideText(await filesApi.readText(p.endpoint, absolute(a.path))) || "(empty file)"),

  write_file: (a, call) =>
    at(a.host, call, async (p) => {
      const path = clean(a.path);
      if (a.text.includes(HIDDEN)) throw new Error(`the text has "${HIDDEN}", which is where the app hid a secret; writing it would destroy the real value. Change only that part with run_command`);
      const exists = await entry(p, path);
      const before = exists ? await filesApi.readText(p.endpoint, path) : null;
      const preview = a.text.length > 3000 ? `${a.text.slice(0, 3000)}\n…` : a.text;
      await call.confirm(
        exists ? tr(`Substituir este arquivo em "${p.name}"?`, `Replace this file on "${p.name}"?`) : tr(`Criar este arquivo em "${p.name}"?`, `Create this file on "${p.name}"?`),
        [path, preview],
        tr("Salvar", "Save"),
      );
      await filesApi.writeText(p.endpoint, path, a.text);
      call.done(
        tr(`${path} salvo em ${p.name}`, `${path} saved on ${p.name}`),
        () =>
          at(a.host, call, async (now) =>
            !!(await entry(now, path)) &&
            restore(() => filesApi.readText(now.endpoint, path), a.text, () => (before === null ? filesApi.remove(now.endpoint, path) : filesApi.writeText(now.endpoint, path, before)))(),
          ),
      );
      return `${exists ? "replaced" : "created"} ${path}`;
    }),

  make_folder: (a, call) =>
    at(a.host, call, async (p) => {
      const path = clean(a.path);
      await filesApi.mkdir(p.endpoint, path);
      call.done(tr(`Pasta ${path} criada em ${p.name}`, `Folder ${path} created on ${p.name}`), () =>
        at(a.host, call, async (now) => {
          // Só some se ainda existir e continuar vazia.
          if (!(await entry(now, path)) || (await list(now, path)).length) return false;
          await filesApi.remove(now.endpoint, path);
          return true;
        }),
      );
      return `created ${path}`;
    }),

  rename_file: (a, call) =>
    at(a.host, call, async (p) => {
      const [from, to] = [clean(a.path), clean(a.new_path)];
      if (await entry(p, to)) throw new Error(`${to} already exists`);
      await filesApi.rename(p.endpoint, from, to);
      call.done(tr(`${from} → ${to} em ${p.name}`, `${from} → ${to} on ${p.name}`), () =>
        at(a.host, call, async (now) => {
          if (!(await entry(now, to)) || (await entry(now, from))) return false;
          await filesApi.rename(now.endpoint, to, from);
          return true;
        }),
      );
      return `renamed to ${to}`;
    }),

  set_permissions: (a, call) =>
    at(a.host, call, async (p) => {
      const path = clean(a.path);
      if (!/^[0-7]{3,4}$/.test(a.mode)) throw new Error('"mode" must be octal, such as "640"');
      const mode = parseInt(a.mode, 8);
      const before = (await entry(p, path))?.permissions;
      if (before === undefined) throw new Error(`${path} does not exist`);
      const octal = (m: number | null) => (m === null ? "?" : (m & 0o7777).toString(8));
      await call.confirm(tr(`Mudar as permissões em "${p.name}"?`, `Change the permissions on "${p.name}"?`), [path, `${octal(before)} → ${a.mode}`], tr("Mudar", "Change"));
      await filesApi.chmod(p.endpoint, path, mode);
      call.done(
        tr(`Permissões de ${path}: ${a.mode}`, `Permissions of ${path}: ${a.mode}`),
        before === null ? undefined : () => at(a.host, call, async (now) => (await filesApi.chmod(now.endpoint, path, before & 0o7777), true)),
      );
      return `${path}: ${octal(before)} → ${a.mode}`;
    }),

  delete_files: (a, call) =>
    at(a.host, call, async (p) => {
      const paths: string[] = a.paths.map(clean);
      const found = await Promise.all(paths.map((x) => entry(p, x)));
      const gone = paths.filter((_, i) => !found[i]);
      if (gone.length) throw new Error(`not found: ${gone.join(", ")}`);
      await call.confirm(
        tr(`Apagar de "${p.name}"?`, `Delete from "${p.name}"?`),
        [...paths.map((x, i) => (found[i]!.isDir ? tr(`${x}/ (pasta, com tudo dentro)`, `${x}/ (folder, with everything inside)`) : x)), tr("Isso não pode ser desfeito.", "This can't be undone.")],
        tr("Apagar", "Delete"),
      );
      for (const x of paths) {
        await filesApi.remove(p.endpoint, x);
        call.done(tr(`${x} apagado de ${p.name}`, `${x} deleted from ${p.name}`));
      }
      return `deleted ${paths.length} item(s)`;
    }),

  copy_files: (a, call) =>
    at(a.from_host, call, (from) =>
      at(a.to_host, call, async (to) => {
        const paths: string[] = a.paths.map(clean);
        const dir = absolute(a.to_folder);
        const there = new Map((await list(to, dir)).map((e) => [e.name, e]));
        const clash = paths.map(baseName).filter((n) => there.has(n));
        await call.confirm(
          tr(`Copiar de "${from.name}" para "${to.name}"?`, `Copy from "${from.name}" to "${to.name}"?`),
          [...paths, `→ ${dir}`, ...(clash.length ? [tr(`Serão substituídos: ${clash.join(", ")}`, `Will be replaced: ${clash.join(", ")}`)] : [])],
          tr("Copiar", "Copy"),
        );
        const known = new Set(useTransfers.getState().transfers.map((t) => t.id));
        const done = transfer(from, paths, to, dir);
        const id = useTransfers.getState().transfers.find((t) => !known.has(t.id))!.id;
        call.onCancel(() => void filesApi.cancel(id));
        const ok = await done;
        const t = useTransfers.getState().transfers.find((x) => x.id === id);
        if (!ok) throw new Error(`the copy did not finish: ${t?.error ?? t?.status}. Part of the files may have been copied`);
        call.done(tr(`${t?.title} copiado: ${t?.route}`, `${t?.title} copied: ${t?.route}`));
        return `copied ${t?.progress?.filesDone ?? paths.length} file(s) to ${paths.map((x) => joinPath(dir, baseName(x))).join(", ")}`;
      }),
    ),

  list_transfers: async () =>
    useTransfers
      .getState()
      .transfers.map((t) => `${t.id} "${t.title}" ${t.route} ${t.status}${t.progress ? ` ${t.progress.filesDone}/${t.progress.filesTotal} files, ${t.progress.file} ${t.progress.transferred}/${t.progress.total} bytes` : ""}${t.error ? `: ${t.error}` : ""}`)
      .join("\n") || "There are no copies.",

  cancel_transfer: async (a: Args) => {
    if (!a.transfer) {
      useTransfers.getState().clear();
      return "finished copies cleared from the list";
    }
    if (!useTransfers.getState().transfers.some((t) => t.id === a.transfer && t.status === "running")) throw new Error("this copy is not in progress; see list_transfers");
    await filesApi.cancel(a.transfer);
    return "canceled";
  },
};
