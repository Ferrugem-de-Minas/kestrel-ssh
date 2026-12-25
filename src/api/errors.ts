// Erros vindos do backend têm sempre `kind` e `message`.

export type AppError =
  | { kind: "validation"; message: string }
  | { kind: "notFound"; message: string; what: string }
  | { kind: "storage"; message: string }
  | { kind: "secret"; message: string }
  | { kind: "secretRequired"; message: string; hostId: string; label: string; passphrase: boolean }
  | { kind: "authFailed"; message: string; hostId: string; label: string; withPassword: boolean }
  | { kind: "teamLocked"; message: string; teamId: string; name: string }
  | { kind: "cancelled"; message: string }
  | { kind: "hostKeyUnknown"; message: string; host: string; port: number; algorithm: string; fingerprint: string }
  | { kind: "hostKeyChanged"; message: string; host: string; port: number; algorithm: string; fingerprint: string }
  | { kind: "ssh"; message: string }
  | { kind: "sftp"; message: string }
  | { kind: "sessionNotFound"; message: string; sessionId: string }
  | { kind: "unknown"; message: string };

export function toAppError(e: unknown): AppError {
  if (e && typeof e === "object" && "kind" in e && "message" in e) return e as AppError;
  if (typeof e === "string") return { kind: "unknown", message: e };
  if (e instanceof Error) return { kind: "unknown", message: e.message };
  return { kind: "unknown", message: String(e) };
}

export function errorMessage(e: unknown): string {
  return toAppError(e).message;
}
