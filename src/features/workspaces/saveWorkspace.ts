import { tr } from "../../lib/i18n";
import { errorMessage } from "../../api/errors";
import { workspacesApi } from "../../api/vault";
import { dialogs } from "../../state/dialogsStore";
import { paneHostId, tabTitle, type Tab } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";
import { useWorkspaces } from "../../state/vaultStores";

/** Guarda os terminais de uma aba como modelo. Só hosts salvos e terminais locais podem ser reabertos. */
export async function saveWorkspace(tab: Tab) {
  const { notify } = useUi.getState();
  const panes = tab.panes.filter((p) => p.target.type === "host" || p.target.type === "local");
  if (panes.length === 0) {
    notify(tr("Só hosts salvos e terminais locais entram num workspace.", "Only saved hosts and local terminals can be part of a workspace."), "error");
    return;
  }
  const { workspaces, load } = useWorkspaces.getState();
  const name = await dialogs.askText(tr("Salvar como workspace", "Save as workspace"), tr("Nome", "Name"), tabTitle(tab));
  if (!name) return;
  const same = workspaces.find((w) => w.name === name);
  if (same && !(await dialogs.confirm(tr("Substituir workspace", "Replace workspace"), tr(`Já existe "${name}". Substituir?`, `"${name}" already exists. Replace it?`), { confirmLabel: tr("Substituir", "Replace") }))) return;
  try {
    await workspacesApi.save({
      id: same?.id ?? "",
      name,
      layout: tab.layout,
      panes: panes.map((p) => ({ hostId: paneHostId(p), title: p.title, command: p.command })),
    });
    await load();
    notify(tr(`Workspace "${name}" salvo.`, `Workspace "${name}" saved.`));
  } catch (e) {
    notify(errorMessage(e), "error");
  }
}
