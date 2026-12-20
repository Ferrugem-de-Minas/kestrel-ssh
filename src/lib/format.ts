import { locale, tr } from "./i18n";

export function formatSize(n: number) {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = n / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  const text = v.toFixed(v < 10 ? 1 : 0);
  return `${tr(text.replace(".", ","), text)} ${units[i]}`;
}

/** Recente vira hora ou "há 3 d"; antigo vira data. */
export function formatDate(seconds: number | null) {
  if (!seconds) return "";
  const d = new Date(seconds * 1000);
  const days = Math.floor((Date.now() - d.getTime()) / 86_400_000);
  if (days < 1) return d.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
  if (days < 7) return tr(`há ${days} d`, `${days} d ago`);
  return d.toLocaleDateString(locale, { day: "2-digit", month: "short", year: days > 300 ? "2-digit" : undefined });
}

export function formatDuration(seconds: number) {
  if (seconds < 60) return `${seconds} s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min`;
  const h = Math.floor(seconds / 3600);
  return `${h} h ${Math.floor((seconds % 3600) / 60)} min`;
}

/** 0o755 -> "rwxr-xr-x" */
export function formatMode(mode: number | null) {
  if (mode == null) return "";
  return [6, 3, 0].map((s) => ["r", "w", "x"].map((c, i) => ((mode >> s) & (4 >> i) ? c : "-")).join("")).join("");
}

export const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export const matches = (query: string, ...fields: (string | null | undefined)[]) => {
  const q = query.trim().toLowerCase();
  return !q || q.split(/\s+/).every((w) => fields.some((f) => f?.toLowerCase().includes(w)));
};

export function joinPath(dir: string, name: string) {
  return dir.endsWith("/") ? dir + name : `${dir}/${name}`;
}

export function parentPath(path: string) {
  const p = path.replace(/\/+$/, "").split("/").slice(0, -1).join("/");
  return p || "/";
}

export function baseName(path: string) {
  return path.replace(/\/+$/, "").split(/[\\/]/).pop() || path;
}
