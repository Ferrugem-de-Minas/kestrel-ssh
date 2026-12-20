import { tr } from "../../lib/i18n";
import { useState } from "react";
import { errorMessage } from "../../api/errors";
import type { Snippet } from "../../api/types";
import { Icon } from "../../components/Icon";
import { Empty, MoreButton, openMenu, PageHeader, SearchInput, type MenuItem } from "../../components/Menu";
import { matches } from "../../lib/format";
import { runSnippetOnHosts } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { useUi } from "../../state/uiStore";
import { useSnippets } from "../../state/vaultStores";

/** Pacotes em ordem alfabética; os snippets sem pacote vêm primeiro. */
export function byPackage(snippets: Snippet[]): [string, Snippet[]][] {
  const map = new Map<string, Snippet[]>();
  for (const s of snippets) map.set(s.package ?? "", [...(map.get(s.package ?? "") ?? []), s]);
  return [...map].sort(([a], [b]) => a.localeCompare(b));
}

export function snippetItems(s: Snippet): MenuItem[] {
  const { edit, go, notify } = useUi.getState();
  return [
    { label: tr("Executar em hosts…", "Run on hosts…"), icon: "play", onSelect: () => runSnippetOnHosts(s) },
    {
      label: tr("Copiar comando", "Copy command"),
      icon: "copy",
      onSelect: () => void navigator.clipboard.writeText(s.command).then(() => notify(tr("Comando copiado.", "Command copied."))),
    },
    {
      label: tr("Editar", "Edit"),
      icon: "edit",
      onSelect: () => {
        go("snippets");
        edit({ type: "snippet", id: s.id });
      },
    },
    "separator",
    {
      label: tr("Apagar", "Delete"),
      icon: "trash",
      danger: true,
      onSelect: async () => {
        const ok = await dialogs.confirm(tr("Apagar snippet", "Delete snippet"), tr(`Apagar "${s.name}"?`, `Delete "${s.name}"?`), { danger: true, confirmLabel: tr("Apagar", "Delete") });
        if (ok) await useSnippets.getState().remove(s.id).catch((e) => notify(errorMessage(e), "error"));
      },
    },
  ];
}

export function SnippetsPage() {
  const snippets = useSnippets((s) => s.snippets);
  const edit = useUi((s) => s.edit);
  const [filter, setFilter] = useState("");
  const visible = snippets.filter((s) => matches(filter, s.name, s.command, s.package));
  return (
    <>
      <PageHeader title="Snippets" hint={tr("Comandos guardados, para um terminal ou para vários hosts de uma vez.", "Saved commands, for one terminal or several hosts at once.")}>
        {snippets.length > 0 && <SearchInput value={filter} onChange={setFilter} placeholder={tr("Buscar snippet", "Search snippets")} />}
        <button className="primary" onClick={() => edit({ type: "snippet" })}>
          <Icon name="plus" size={15} />{tr(" Novo snippet", " New snippet")}
        </button>
      </PageHeader>
      {snippets.length === 0 && (
        <Empty icon="bolt" title={tr("Nenhum snippet ainda", "No snippets yet")}>
          <p>{tr("Guarde os comandos que você digita toda semana.", "Save the commands you type every week.")}</p>
        </Empty>
      )}
      {byPackage(visible).map(([pkg, list]) => (
        <section key={pkg}>
          {pkg && <h2 className="section-title">{pkg}</h2>}
          <div className="cards wide">
            {list.map((s) => (
              <div key={s.id} className="card" onContextMenu={(e) => openMenu(e, snippetItems(s))}>
                <button className="card-main" onClick={() => edit({ type: "snippet", id: s.id })}>
                  <span className="two-lines">
                    <strong>{s.name}</strong>
                    <code>{s.command}</code>
                  </span>
                </button>
                <button className="icon-btn" title={tr("Executar em hosts", "Run on hosts")} aria-label={tr(`Executar ${s.name} em hosts`, `Run ${s.name} on hosts`)} onClick={() => runSnippetOnHosts(s)}>
                  <Icon name="play" size={14} />
                </button>
                <MoreButton label={tr(`Opções de ${s.name}`, `Options for ${s.name}`)} items={() => snippetItems(s)} />
              </div>
            ))}
          </div>
        </section>
      ))}
    </>
  );
}
