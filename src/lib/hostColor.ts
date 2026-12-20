import type { Host } from "../api/types";

/** Cores de identificação: distintas entre si e legíveis nos temas claro e escuro. */
export const hostPalette = ["#d9713f", "#c98a1b", "#7d9a3c", "#3f9b83", "#4a8cc7", "#7a78d1", "#b565b0", "#cf5c73"];

/** Cor escolhida no host ou, sem ela, uma fixa derivada do id. */
export function hostColor(host: Pick<Host, "id"> & { color?: string | null }): string {
  if (host.color) return host.color;
  let h = 0;
  for (const ch of host.id) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return hostPalette[h % hostPalette.length];
}

/** Até duas letras do nome: "web-01" -> "W1", "Servidor de teste" -> "SD". */
export function hostInitials(label: string): string {
  const words = label.trim().split(/[\s\-_.()@]+/).filter(Boolean);
  if (words.length === 0) return "?";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  // O fim do número é o que distingue web-01 de web-02.
  const second = /^\d+$/.test(words[1]) ? words[1].slice(-1) : words[1][0];
  return (words[0][0] + second).toUpperCase();
}

export function hostAddress(host: Pick<Host, "username" | "hostname" | "port">): string {
  const user = host.username ? `${host.username}@` : "";
  return `${user}${host.hostname}${host.port !== 22 ? `:${host.port}` : ""}`;
}

const osNames: Record<string, string> = {
  ubuntu: "Ubuntu",
  debian: "Debian",
  alpine: "Alpine",
  centos: "CentOS",
  rhel: "Red Hat",
  fedora: "Fedora",
  arch: "Arch",
  rocky: "Rocky",
  almalinux: "AlmaLinux",
  amzn: "Amazon Linux",
  ol: "Oracle Linux",
  raspbian: "Raspberry Pi OS",
  "opensuse-leap": "openSUSE",
  darwin: "macOS",
  freebsd: "FreeBSD",
  linux: "Linux",
};

export const osName = (os: string | null) => (os ? (osNames[os] ?? os) : null);
