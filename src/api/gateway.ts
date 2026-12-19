import { invoke } from "@tauri-apps/api/core";
import { toAppError } from "./errors";

/**
 * Único ponto do frontend que chama `invoke`.
 * Normaliza qualquer falha em `AppError`, para a UI nunca lidar com erro cru.
 */
export async function call<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(command, args);
  } catch (e) {
    throw toAppError(e);
  }
}
