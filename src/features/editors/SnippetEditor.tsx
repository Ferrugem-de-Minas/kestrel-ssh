import { tr } from "../../lib/i18n";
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
    const ids = await dialogs.pickHosts(tr("Hosts deste snippet", "Hosts for this snippet"), tr("Escolher", "Choose"), hostIds);
    if (ids) setHostIds(ids);
  };
  const submit = async () => {
    await save(id ?? null, { name, command, package: pkg || null, hostIds });
    return tr(`Snippet "${name.trim()}" salvo.`, `Snippet "${name.trim()}" saved.`);
  };

  return (
    <EditorForm title={snippet ? tr("Editar snippet", "Edit snippet") : tr("Novo snippet", "New snippet")} onSubmit={submit}>
      <Field label={tr("Nome", "Name")}>
        <input autoFocus required value={name} onChange={(e) => setName(e.target.value)} />
      </Field>
      <Field
        label={tr("Comando", "Command")}
        hint={
          vars.length
            ? tr(`Vai perguntar: ${vars.map((v) => v.name).join(", ")}`, `Will ask for: ${vars.map((v) => v.name).join(", ")}`)
            : tr("Use {{nome}} ou {{nome:padrão}} para perguntar um valor ao executar.", "Use {{name}} or {{name:default}} to ask for a value when running.")
        }
      >
        <textarea required rows={7} value={command} spellCheck={false} onChange={(e) => setCommand(e.target.value)} />
      </Field>
      <Field label={tr("Pacote", "Package")}>
        <input value={pkg} list="packages" placeholder={tr("Nenhum", "None")} onChange={(e) => setPkg(e.target.value)} />
        <datalist id="packages">
          {packages.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </Field>
      <div className="field">
        <span className="field-label">{tr("Hosts habituais", "Usual hosts")}</span>
        <button type="button" onClick={pick}>
          {hostIds.length ? plural(hostIds.length, tr("host escolhido", "host chosen"), tr("hosts escolhidos", "hosts chosen")) : tr("Escolher hosts…", "Choose hosts…")}
        </button>
        <span className="field-hint">{tr("Já vêm marcados em \"Executar em hosts\".", "Already selected in \"Run on hosts\".")}</span>
      </div>
    </EditorForm>
  );
}
