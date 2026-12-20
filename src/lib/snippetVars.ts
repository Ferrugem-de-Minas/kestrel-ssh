export interface SnippetVar {
  name: string;
  initial: string;
}

const pattern = /\{\{\s*([^{}:]+?)\s*(?::([^{}]*))?\}\}/g;

/** Variáveis de um snippet: `{{nome}}` ou `{{nome:valor padrão}}`, sem repetir. */
export function snippetVars(command: string): SnippetVar[] {
  const vars = new Map<string, string>();
  for (const [, name, initial] of command.matchAll(pattern)) {
    if (!vars.get(name)) vars.set(name, initial ?? "");
  }
  return [...vars].map(([name, initial]) => ({ name, initial }));
}

export function fillSnippet(command: string, values: Record<string, string>): string {
  return command.replace(pattern, (_, name) => values[name] ?? "");
}
