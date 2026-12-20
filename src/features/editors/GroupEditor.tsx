import { useState } from "react";
import type { Group } from "../../api/types";
import { Field } from "../../components/fields";
import { useHosts } from "../../state/hostsStore";
import { EditorForm } from "./EditorForm";
import { AuthFields, EnvFields, JumpFields, StartupField, ThemeField } from "./shared";

const blank: Group = { path: "", username: null, auth: null, jumpHostIds: [], startupSnippetId: null, theme: null, env: [] };

export function GroupEditor({ path, parent }: { path?: string; parent?: string | null }) {
  const { groups, saveGroup } = useHosts();
  const [g, setGroup] = useState<Group>(
    () => groups.find((x) => x.path === path) ?? { ...blank, path: path ?? (parent ? `${parent}/` : "") },
  );
  const set = (patch: Partial<Group>) => setGroup((x) => ({ ...x, ...patch }));

  return (
    <EditorForm title={path ? "Editar grupo" : "Novo grupo"} onSubmit={async () => `Grupo "${(await saveGroup(path ?? null, g)).path}" salvo.`}>
      <Field label="Nome" hint="Use / para subgrupos: Produção/Web">
        <input autoFocus value={g.path} required onChange={(e) => set({ path: e.target.value })} />
      </Field>
      <hr />
      <p className="hint">O que você preencher aqui vale para os hosts do grupo que não definirem o seu.</p>
      <Field label="Usuário">
        <input
          value={g.username ?? ""}
          placeholder="Cada host define o seu"
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => set({ username: e.target.value || null })}
        />
      </Field>
      <AuthFields
        value={g.auth}
        onChange={(auth) => set({ auth })}
        types={["identity", "storedKey", "agent", "interactive"]}
        empty="Cada host define a sua"
      />
      <JumpFields value={g.jumpHostIds} onChange={(jumpHostIds) => set({ jumpHostIds })} />
      <StartupField value={g.startupSnippetId} onChange={(startupSnippetId) => set({ startupSnippetId })} />
      <ThemeField value={g.theme} onChange={(theme) => set({ theme })} />
      <EnvFields value={g.env} onChange={(env) => set({ env })} />
    </EditorForm>
  );
}
