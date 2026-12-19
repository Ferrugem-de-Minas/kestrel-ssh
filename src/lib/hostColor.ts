import type { Host } from "../api/types";

// Cores de identificação dos hosts: legíveis no fundo escuro e distintas entre si.
const palette = ["#f2a65a", "#7dd3c0", "#8cb8ff", "#c89bff", "#ff8fa3", "#e5d26b", "#8fd694", "#ffb38a"];

/** Cor fixa de um host, derivada do id: muda de host para host, nunca entre aberturas do app. */
export function hostColor(host: Pick<Host, "id">): string {
  let h = 0;
  for (const ch of host.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

/** Até duas letras do nome: "web-01" -> "W0", "Servidor de teste" -> "ST". */
export function hostInitials(label: string): string {
  const words = label.trim().split(/[\s\-_.()]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return (words[0][0] + words[1][0]).toUpperCase();
}

export function hostAddress(host: Pick<Host, "username" | "hostname" | "port">): string {
  return `${host.username}@${host.hostname}${host.port !== 22 ? `:${host.port}` : ""}`;
}
