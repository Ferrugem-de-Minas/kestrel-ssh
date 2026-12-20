import { tr } from "../../lib/i18n";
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
      tr("Criar backup", "Create backup"),
      [
        { name: "a", label: tr("Senha do backup", "Backup password"), secret: true, placeholder: tr("Ao menos 8 caracteres", "At least 8 characters") },
        { name: "b", label: tr("Repita a senha", "Repeat the password"), secret: true },
      ],
      {
        message: tr("O arquivo leva tudo, inclusive senhas e chaves privadas, cifrado com esta senha. Sem ela não há como abrir.", "The file includes everything, passwords and private keys too, encrypted with this password. Without it, the file can't be opened."),
        submitLabel: tr("Continuar", "Continue"),
      },
    );
    if (!r) return;
    if (r.a !== r.b) return notify(tr("As senhas não são iguais.", "The passwords don't match."), "error");
    const path = await save({ title: tr("Salvar backup", "Save backup"), defaultPath: `kestrel-${new Date().toISOString().slice(0, 10)}.kestrel` });
    if (!path) return;
    await run(async () => {
      await backupApi.export(path, r.a, currentSettings());
      notify(tr("Backup criado.", "Backup created."));
    });
  };

  const restore = async () => {
    const path = await open({ multiple: false, directory: false, title: tr("Escolher backup", "Choose backup") });
    if (typeof path !== "string") return;
    const r = await dialogs.askForm(tr("Restaurar backup", "Restore backup"), [{ name: "a", label: tr("Senha do backup", "Backup password"), secret: true }], {
      message: tr("Os itens do backup são juntados aos daqui. Um item que exista nos dois fica com a versão do backup.", "The backup's items are merged with the ones here. If an item exists in both, the backup's version is kept."),
      submitLabel: tr("Restaurar", "Restore"),
    });
    if (!r) return;
    await run(async () => {
      const done = await backupApi.import(path, r.a);
      restoreSettings(done.settings);
      for (const store of [useHosts, useKeychain, useSnippets, useTunnels, useWorkspaces]) await store.getState().load();
      const parts = [plural(done.hosts, "host", "hosts"), plural(done.keys, tr("chave", "key"), tr("chaves", "keys")), plural(done.snippets, "snippet", "snippets")];
      notify(tr(`Backup restaurado: ${parts.join(", ")}.`, `Backup restored: ${parts.join(", ")}.`));
    });
  };

  return (
    <>
      <p className="hint">
        {tr("Um arquivo cifrado com hosts, chaves, senhas, snippets, túneis e preferências. Para usar o mesmo cofre em outro computador, crie aqui e restaure lá.", "An encrypted file with hosts, keys, passwords, snippets, tunnels and settings. To use the same vault on another computer, create it here and restore it there.")}
      </p>
      <div className="row">
        <button disabled={busy} onClick={create}>
          <Icon name="download" size={15} />{tr(" Criar backup…", " Create backup…")}
        </button>
        <button disabled={busy} onClick={restore}>
          <Icon name="import" size={15} />{tr(" Restaurar backup…", " Restore backup…")}
        </button>
      </div>
    </>
  );
}
