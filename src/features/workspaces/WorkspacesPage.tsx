import { tr } from "../../lib/i18n";
import { errorMessage } from "../../api/errors";
import type { WorkspaceTemplate } from "../../api/types";
import { workspacesApi } from "../../api/vault";
import { Icon } from "../../components/Icon";
import { Empty, MoreButton, openMenu, PageHeader, type MenuItem } from "../../components/Menu";
import { plural } from "../../lib/format";
import { openWorkspace } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { findHost, useHosts } from "../../state/hostsStore";
import { useUi } from "../../state/uiStore";
import { useWorkspaces } from "../../state/vaultStores";
import { paneGrid, paneSpan } from "../terminal/paneGrid";

const apply = async (action: Promise<unknown>) => {
  await action.catch((e) => useUi.getState().notify(errorMessage(e), "error"));
  await useWorkspaces.getState().load();
};

export function WorkspacesPage() {
  const { workspaces } = useWorkspaces();
  const hosts = useHosts((s) => s.hosts);

  const create = async () => {
    const ids = await dialogs.pickHosts(tr("Hosts do workspace", "Workspace hosts"), tr("Continuar", "Continue"));
    if (!ids?.length) return;
    const name = await dialogs.askText(tr("Novo workspace", "New workspace"), tr("Nome", "Name"));
    if (!name) return;
    const panes = ids.map((hostId) => ({ hostId, title: findHost(hostId)?.label ?? null, command: null }));
    await apply(workspacesApi.save({ id: "", name, layout: "grid", panes }));
  };

  return (
    <>
      <PageHeader title="Workspaces" hint={tr("Vários terminais que se abrem juntos, lado a lado.", "Several terminals that open together, side by side.")}>
        <button className="primary" disabled={hosts.length === 0} onClick={create}>
          <Icon name="plus" size={15} />{tr(" Novo workspace", " New workspace")}
        </button>
      </PageHeader>
      {workspaces.length === 0 && (
        <Empty icon="grid" title={tr("Nenhum workspace ainda", "No workspaces yet")}>
          <p>{tr("Escolha os hosts aqui, ou divida um terminal e use \"Salvar como workspace\" no menu da aba.", "Choose the hosts here, or split a terminal and use \"Save as workspace\" in the tab menu.")}</p>
        </Empty>
      )}
      <div className="cards">
        {workspaces.map((w) => (
          <WorkspaceCard key={w.id} workspace={w} />
        ))}
      </div>
    </>
  );
}

function WorkspaceCard({ workspace: w }: { workspace: WorkspaceTemplate }) {
  const rename = async () => {
    const name = await dialogs.askText(tr("Renomear workspace", "Rename workspace"), tr("Nome", "Name"), w.name);
    if (name) await apply(workspacesApi.save({ ...w, name }));
  };
  const commands = async () => {
    const r = await dialogs.askForm(
      tr("Comandos ao abrir", "Commands on open"),
      w.panes.map((p, i) => ({
        name: String(i),
        label: p.title ?? tr("Terminal local", "Local terminal"),
        initial: p.command ?? "",
        placeholder: tr("ex.: cd /var/www && git status", "e.g. cd /var/www && git status"),
      })),
      { submitLabel: tr("Salvar", "Save") },
    );
    if (r) await apply(workspacesApi.save({ ...w, panes: w.panes.map((p, i) => ({ ...p, command: r[i].trim() || null })) }));
  };
  const remove = async () => {
    const ok = await dialogs.confirm(tr("Apagar workspace", "Delete workspace"), tr(`Apagar "${w.name}"? Os hosts continuam salvos.`, `Delete "${w.name}"? Its hosts stay saved.`), {
      danger: true,
      confirmLabel: tr("Apagar", "Delete"),
    });
    if (ok) await apply(workspacesApi.remove(w.id));
  };
  const items = (): MenuItem[] => [
    { label: tr("Abrir", "Open"), icon: "terminal", onSelect: () => openWorkspace(w) },
    { label: tr("Renomear…", "Rename…"), icon: "edit", onSelect: rename },
    { label: tr("Comandos ao abrir…", "Commands on open…"), icon: "bolt", onSelect: commands },
    "separator",
    { label: tr("Apagar", "Delete"), icon: "trash", danger: true, onSelect: remove },
  ];
  const shown = w.panes.slice(0, 9);
  return (
    <div className="card" onContextMenu={(e) => openMenu(e, items())}>
      <button className="card-main" onClick={() => openWorkspace(w)}>
        <span className="mini-grid" style={paneGrid(w.layout, shown.length)} aria-hidden="true">
          {shown.map((_, i) => (
            <span key={i} style={paneSpan(w.layout, shown.length, i)} />
          ))}
        </span>
        <span className="two-lines">
          <strong>{w.name}</strong>
          <small title={w.panes.map((p) => p.title).join(", ")}>{plural(w.panes.length, "terminal", tr("terminais", "terminals"))}</small>
        </span>
      </button>
      <MoreButton label={tr(`Opções de ${w.name}`, `Options for ${w.name}`)} items={items} />
    </div>
  );
}
