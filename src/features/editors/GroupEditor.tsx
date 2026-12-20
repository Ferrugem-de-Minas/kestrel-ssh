import { tr } from "../../lib/i18n";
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
    <EditorForm title={path ? tr("Editar grupo", "Edit group") : tr("Novo grupo", "New group")} onSubmit={async () => tr(`Grupo "${(await saveGroup(path ?? null, g)).path}" salvo.`, `Group "${(await saveGroup(path ?? null, g)).path}" saved.`)}>
      <Field label={tr("Nome", "Name")} hint={tr("Use / para subgrupos: Produção/Web", "Use / for subgroups: Production/Web")}>
        <input autoFocus value={g.path} required onChange={(e) => set({ path: e.target.value })} />
      </Field>
      <hr />
      <p className="hint">{tr("O que você preencher aqui vale para os hosts do grupo que não definirem o seu.", "What you fill in here applies to the group's hosts that don't set their own.")}</p>
      <Field label={tr("Usuário", "Username")}>
        <input
          value={g.username ?? ""}
          placeholder={tr("Cada host define o seu", "Each host sets its own")}
          spellCheck={false}
          autoCapitalize="off"
          onChange={(e) => set({ username: e.target.value || null })}
        />
      </Field>
      <AuthFields
        value={g.auth}
        onChange={(auth) => set({ auth })}
        types={["identity", "storedKey", "agent", "interactive"]}
        empty={tr("Cada host define a sua", "Each host sets its own")}
      />
      <JumpFields value={g.jumpHostIds} onChange={(jumpHostIds) => set({ jumpHostIds })} />
      <StartupField value={g.startupSnippetId} onChange={(startupSnippetId) => set({ startupSnippetId })} />
      <ThemeField value={g.theme} onChange={(theme) => set({ theme })} />
      <EnvFields value={g.env} onChange={(env) => set({ env })} />
    </EditorForm>
  );
}
