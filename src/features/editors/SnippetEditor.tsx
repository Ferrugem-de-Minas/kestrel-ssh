import { useState } from "react";
import { Field } from "../../components/fields";
import { plural } from "../../lib/format";
import { snippetVars } from "../../lib/snippetVars";
import { dialogs } from "../../state/dialogsStore";
import { useSnippets } from "../../state/vaultStores";
import { EditorForm } from "./EditorForm";

export function SnippetEditor({ id }: { id?: string }) {
  const { snippets, save } = useSnippets();
  const snippet = snippets.find((s) => s.id === id);
  const [name, setName] = useState(snippet?.name ?? "");
  const [command, setCommand] = useState(snippet?.command ?? "");
  const [pkg, setPkg] = useState(snippet?.package ?? "");
  const [hostIds, setHostIds] = useState(snippet?.hostIds ?? []);
  const vars = snippetVars(command);
  const packages = [...new Set(snippets.flatMap((s) => s.package ?? []))];

  const pick = async () => {
    const ids = await dialogs.pickHosts("Hosts deste snippet", "Escolher", hostIds);
    if (ids) setHostIds(ids);
  };
  const submit = async () => {
    await save(id ?? null, { name, command, package: pkg || null, hostIds });
    return `Snippet "${name.trim()}" salvo.`;
  };

  return (
    <EditorForm title={snippet ? "Editar snippet" : "Novo snippet"} onSubmit={submit}>
      <Field label="Nome">
        <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field
        label="Comando"
        hint={
          vars.length
            ? `Vai perguntar: ${vars.map((v) => v.name).join(", ")}`
            : "Use {{nome}} ou {{nome:padrão}} para perguntar um valor ao executar."
        }
      >
        <textarea required rows={7} value={command} spellCheck={false} onChange={(e) => setCommand(e.target.value)} />
      </Field>
      <Field label="Pacote">
        <input value={pkg} list="packages" placeholder="Nenhum" onChange={(e) => setPkg(e.target.value)} />
        <datalist id="packages">
          {packages.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </Field>
      <div className="field">
        <span className="field-label">Hosts habituais</span>
        <button type="button" onClick={pick}>
          {hostIds.length ? plural(hostIds.length, "host escolhido", "hosts escolhidos") : "Escolher hosts…"}
        </button>
        <span className="field-hint">Já vêm marcados em "Executar em hosts".</span>
      </div>
    </EditorForm>
  );
}
