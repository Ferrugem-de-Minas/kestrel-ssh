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
    const names = clash.slice(0, 3).join(", ") + (clash.length > 3 ? ` e mais ${clash.length - 3}` : "");
    return await dialogs.confirm("Substituir no destino", `Já existe no destino: ${names}. Arquivos com o mesmo nome serão substituídos.`, {
      confirmLabel: "Substituir",
    });
  } catch (e) {
    useUi.getState().notify(errorMessage(e), "error");
    return false;
  }
}
