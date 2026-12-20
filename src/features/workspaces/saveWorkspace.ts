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
    notify("Só hosts salvos e terminais locais entram num workspace.", "error");
    return;
  }
  const { workspaces, load } = useWorkspaces.getState();
  const name = await dialogs.askText("Salvar como workspace", "Nome", tabTitle(tab));
  if (!name) return;
  const same = workspaces.find((w) => w.name === name);
  if (same && !(await dialogs.confirm("Substituir workspace", `Já existe "${name}". Substituir?`, { confirmLabel: "Substituir" }))) return;
  try {
    await workspacesApi.save({
      id: same?.id ?? "",
      name,
      layout: tab.layout,
      panes: panes.map((p) => ({ hostId: paneHostId(p), title: p.title, command: p.command })),
    });
    await load();
    notify(`Workspace "${name}" salvo.`);
  } catch (e) {
    notify(errorMessage(e), "error");
  }
}
