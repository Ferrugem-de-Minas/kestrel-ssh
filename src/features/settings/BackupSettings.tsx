import { open, save } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { errorMessage } from "../../api/errors";
import { backupApi } from "../../api/vault";
import { Icon } from "../../components/Icon";
import { plural } from "../../lib/format";
import { dialogs } from "../../state/dialogsStore";
import { useHosts } from "../../state/hostsStore";
import { currentSettings, restoreSettings } from "../../state/settingsStore";
import { useUi } from "../../state/uiStore";
import { useKeychain, useSnippets, useTunnels, useWorkspaces } from "../../state/vaultStores";

export function BackupSettings() {
  const notify = useUi((s) => s.notify);
  const [busy, setBusy] = useState(false);
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    await fn().catch((e) => notify(errorMessage(e), "error"));
    setBusy(false);
  };

  const create = async () => {
    const r = await dialogs.askForm(
      "Criar backup",
      [
        { name: "a", label: "Senha do backup", secret: true, placeholder: "Ao menos 8 caracteres" },
        { name: "b", label: "Repita a senha", secret: true },
      ],
      {
        message: "O arquivo leva tudo, inclusive senhas e chaves privadas, cifrado com esta senha. Sem ela não há como abrir.",
        submitLabel: "Continuar",
      },
    );
    if (!r) return;
    if (r.a !== r.b) return notify("As senhas não são iguais.", "error");
    const path = await save({ title: "Salvar backup", defaultPath: `kestrel-${new Date().toISOString().slice(0, 10)}.kestrel` });
    if (!path) return;
    await run(async () => {
      await backupApi.export(path, r.a, currentSettings());
      notify("Backup criado.");
    });
  };

  const restore = async () => {
    const path = await open({ multiple: false, directory: false, title: "Escolher backup" });
    if (typeof path !== "string") return;
    const r = await dialogs.askForm("Restaurar backup", [{ name: "a", label: "Senha do backup", secret: true }], {
      message: "Os itens do backup são juntados aos daqui. Um item que exista nos dois fica com a versão do backup.",
      submitLabel: "Restaurar",
    });
    if (!r) return;
    await run(async () => {
      const done = await backupApi.import(path, r.a);
      restoreSettings(done.settings);
      for (const store of [useHosts, useKeychain, useSnippets, useTunnels, useWorkspaces]) await store.getState().load();
      const parts = [plural(done.hosts, "host", "hosts"), plural(done.keys, "chave", "chaves"), plural(done.snippets, "snippet", "snippets")];
      notify(`Backup restaurado: ${parts.join(", ")}.`);
    });
  };

  return (
    <>
      <p className="hint">
        Um arquivo cifrado com hosts, chaves, senhas, snippets, túneis e preferências. Para usar o mesmo cofre em outro
        computador, crie aqui e restaure lá.
      </p>
      <div className="row">
        <button disabled={busy} onClick={create}>
          <Icon name="download" size={15} /> Criar backup…
        </button>
        <button disabled={busy} onClick={restore}>
          <Icon name="import" size={15} /> Restaurar backup…
        </button>
      </div>
    </>
  );
}
