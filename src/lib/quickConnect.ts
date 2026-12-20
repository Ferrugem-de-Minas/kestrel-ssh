import type { SessionTarget } from "../api/types";

type Quick = Extract<SessionTarget, { type: "quick" }>;

/** Entende `user@host`, `user@host:2222`, `ssh user@host -p 2222` e `ssh://user@host`. */
export function parseQuickConnect(text: string): Quick | null {
  let rest = text.trim().replace(/^ssh:\/\//, "").replace(/^ssh\s+/, "");
  let port = 22;
  rest = rest
    .replace(/(?:^|\s)-p\s*(\d+)/, (_, p) => {
      port = Number(p);
      return " ";
    })
    .trim();
  const m = rest.match(/^([^\s@]+)@(\[[0-9a-fA-F:]+\]|[^\s@:]+)(?::(\d+))?$/);
  if (!m) return null;
  if (m[3]) port = Number(m[3]);
  if (port < 1 || port > 65535) return null;
  return { type: "quick", username: m[1], hostname: m[2].replace(/^\[|\]$/g, ""), port };
}

export const quickLabel = (q: Quick) => `${q.username}@${q.hostname}${q.port !== 22 ? `:${q.port}` : ""}`;
