/** O que cada ferramenta do MCP faz. Usa as mesmas apis, stores e fluxos das telas. */
import { undoLast, type Handler } from "./bridge";
import { fileTools } from "./files";
import { hostTools } from "./hosts";
import { teamTools } from "./teams";
import { terminalTools } from "./terminals";
import { vaultTools } from "./vault";

export const handlers: Record<string, Handler> = { ...hostTools, ...terminalTools, ...fileTools, ...vaultTools, ...teamTools, undo: undoLast };
