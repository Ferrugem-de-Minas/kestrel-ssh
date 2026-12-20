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
    const ids = await dialogs.pickHosts("Hosts do workspace", "Continuar");
    if (!ids?.length) return;
    const name = await dialogs.askText("Novo workspace", "Nome");
    if (!name) return;
    const panes = ids.map((hostId) => ({ hostId, title: findHost(hostId)?.label ?? null, command: null }));
    await apply(workspacesApi.save({ id: "", name, layout: "grid", panes }));
  };

  return (
    <>
      <PageHeader title="Workspaces" hint="Vários terminais que se abrem juntos, lado a lado.">
        <button className="primary" disabled={hosts.length === 0} onClick={create}>
          <Icon name="plus" size={15} /> Novo workspace
        </button>
      </PageHeader>
      {workspaces.length === 0 && (
        <Empty icon="grid" title="Nenhum workspace ainda">
          <p>Escolha os hosts aqui, ou divida um terminal e use "Salvar como workspace" no menu da aba.</p>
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
    const name = await dialogs.askText("Renomear workspace", "Nome", w.name);
    if (name) await apply(workspacesApi.save({ ...w, name }));
  };
  const commands = async () => {
    const r = await dialogs.askForm(
      "Comandos ao abrir",
      w.panes.map((p, i) => ({
        name: String(i),
        label: p.title ?? "Terminal local",
        initial: p.command ?? "",
        placeholder: "ex.: cd /var/www && git status",
      })),
      { submitLabel: "Salvar" },
    );
    if (r) await apply(workspacesApi.save({ ...w, panes: w.panes.map((p, i) => ({ ...p, command: r[i].trim() || null })) }));
  };
  const remove = async () => {
    const ok = await dialogs.confirm("Apagar workspace", `Apagar "${w.name}"? Os hosts continuam salvos.`, {
      danger: true,
      confirmLabel: "Apagar",
    });
    if (ok) await apply(workspacesApi.remove(w.id));
  };
  const items = (): MenuItem[] => [
    { label: "Abrir", icon: "terminal", onSelect: () => openWorkspace(w) },
    { label: "Renomear…", icon: "edit", onSelect: rename },
    { label: "Comandos ao abrir…", icon: "bolt", onSelect: commands },
    "separator",
    { label: "Apagar", icon: "trash", danger: true, onSelect: remove },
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
          <small title={w.panes.map((p) => p.title).join(", ")}>{plural(w.panes.length, "terminal", "terminais")}</small>
        </span>
      </button>
      <MoreButton label={`Opções de ${w.name}`} items={items} />
    </div>
  );
}
