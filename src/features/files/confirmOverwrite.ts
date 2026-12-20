import { tr } from "../../lib/i18n";
import { errorMessage } from "../../api/errors";
import { filesApi } from "../../api/files";
import type { Endpoint } from "../../api/types";
import { baseName } from "../../lib/format";
import { dialogs } from "../../state/dialogsStore";
import { useUi } from "../../state/uiStore";

/** Avisa antes de substituir o que já existe no destino. `false` cancela a cópia. */
export async function confirmOverwrite(endpoint: Endpoint, dir: string, files: string[]): Promise<boolean> {
  try {
    const existing = new Set((await filesApi.list(endpoint, dir)).map((e) => e.name));
    const clash = files.map(baseName).filter((n) => existing.has(n));
    if (clash.length === 0) return true;
    const names = clash.slice(0, 3).join(", ") + (clash.length > 3 ? tr(` e mais ${clash.length - 3}`, ` and ${clash.length - 3} more`) : "");
    return await dialogs.confirm(tr("Substituir no destino", "Replace at the destination"), tr(`Já existe no destino: ${names}. Arquivos com o mesmo nome serão substituídos.`, `Already at the destination: ${names}. Files with the same name will be replaced.`), {
      confirmLabel: tr("Substituir", "Replace"),
    });
  } catch (e) {
    useUi.getState().notify(errorMessage(e), "error");
    return false;
  }
}
