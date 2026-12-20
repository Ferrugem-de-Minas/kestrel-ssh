import type { Snippet } from "../api/types";
import { snippetVars } from "../lib/snippetVars";
import type { HistoryItem } from "../state/historyStore";

export interface Suggestion {
  kind: "history" | "snippet" | "command" | "password";
  text: string;
  detail?: string;
}

const common = `ls -la|cd ..|df -h|du -sh *|free -h|top|htop|uptime|whoami|ps aux|ps aux --sort=-%mem | head|kill -9 |chmod +x |chown -R |tar -czvf |tar -xzvf |grep -rn "" .|find . -name ""|tail -f |less |ssh-copy-id |curl -I |wget |ip addr|ss -tulpn|ping -c 4 |dig +short |journalctl -xe|journalctl -u |journalctl -f|systemctl status |systemctl restart |systemctl enable --now |systemctl list-units --failed|sudo apt update && sudo apt upgrade|sudo apt install |sudo dnf install |docker ps|docker ps -a|docker logs -f |docker exec -it |docker compose up -d|docker compose down|docker compose logs -f|docker images|docker system df|docker stats|docker service ls|docker service logs -f |git status|git pull|git log --oneline -20|git diff|git checkout |kubectl get pods|kubectl get pods -A|kubectl logs -f |kubectl describe pod |nginx -t|crontab -e|history | tail -50`
  // `a | b` é um comando só; a barra que separa itens não tem espaço depois.
  .split(/\|(?! )/);

const MAX = 7;

/** Histórico do host, histórico geral, snippets e comandos comuns, nessa ordem. */
export function suggest(
  line: string,
  hostId: string | null,
  history: HistoryItem[],
  remote: string[],
  snippets: Snippet[],
): Suggestion[] {
  const typed = line.trimStart();
  if (typed.length < 2) return [];
  const q = typed.toLowerCase();
  const out: Suggestion[] = [];
  const seen = new Set([typed.trim()]);
  const add = (s: Suggestion) => {
    if (out.length >= MAX || seen.has(s.text.trim())) return;
    seen.add(s.text.trim());
    out.push(s);
  };
  const starts = (c: string) => c.startsWith(typed);

  // Snippets com variáveis precisam de um diálogo, então não entram aqui.
  const plain = snippets.filter((s) => !s.command.includes("\n") && snippetVars(s.command).length === 0);
  plain
    .filter((s) => s.name.toLowerCase().startsWith(q) || starts(s.command))
    .slice(0, 2)
    .forEach((s) => add({ kind: "snippet", text: s.command, detail: s.name }));
  const mine = history.filter((h) => h.hostId === hostId);
  mine.filter((h) => starts(h.command)).forEach((h) => add({ kind: "history", text: h.command }));
  remote.filter(starts).forEach((c) => add({ kind: "history", text: c }));
  history.filter((h) => starts(h.command)).forEach((h) => add({ kind: "history", text: h.command }));
  common.filter(starts).forEach((c) => add({ kind: "command", text: c }));
  return out;
}
