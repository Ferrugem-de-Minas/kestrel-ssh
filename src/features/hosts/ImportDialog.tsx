import { open } from "@tauri-apps/plugin-dialog";
import { useState } from "react";
import { errorMessage } from "../../api/errors";
import type { ImportCandidate, ImportFormat } from "../../api/types";
import { importApi } from "../../api/vault";
import { IconAvatar } from "../../components/HostAvatar";
import type { IconName } from "../../components/Icon";
import { Modal } from "../../components/Modal";
import { plural } from "../../lib/format";
import { hostAddress } from "../../lib/hostColor";
import { useHosts } from "../../state/hostsStore";
import { useUi } from "../../state/uiStore";

const sources: { format: ImportFormat; title: string; hint: string; icon: IconName; path?: string }[] = [
  { format: "sshConfig", title: "~/.ssh/config", hint: "Hosts, usuários, chaves e ProxyJump do OpenSSH", icon: "terminal", path: "~/.ssh/config" },
  { format: "csv", title: "CSV", hint: "Com cabeçalho; aceita o modelo do Termius", icon: "list" },
  { format: "putty", title: "PuTTY", hint: "Arquivo .reg exportado do Windows", icon: "server" },
  { format: "mobaXterm", title: "MobaXterm", hint: "Sessões em .mxtsessions, .mobaconf ou .ini", icon: "server" },
];

export function ImportDialog({ onClose }: { onClose: () => void }) {
  const [found, setFound] = useState<ImportCandidate[] | null>(null);
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const read = async (s: (typeof sources)[number]) => {
    const path = s.path ?? (await open({ multiple: false, directory: false, title: `Importar de ${s.title}` }));
    if (typeof path !== "string") return;
    setError(null);
    try {
      const list = await importApi.preview(s.format, path);
      setFound(list);
      // Os que já existem começam desmarcados.
      setChosen(new Set(list.flatMap((c, i) => (c.duplicate ? [] : [i]))));
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  const commit = async () => {
    setBusy(true);
    try {
      const n = await importApi.commit(found!.filter((_, i) => chosen.has(i)));
      useUi.getState().notify(plural(n, "host importado.", "hosts importados."));
      onClose();
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
      // Uma falha no meio pode ter criado parte dos hosts.
      await useHosts.getState().load();
    }
  };

  const toggle = (i: number) => {
    const next = new Set(chosen);
    if (!next.delete(i)) next.add(i);
    setChosen(next);
  };

  return (
    <Modal
      title={found ? "Escolha o que importar" : "Importar hosts"}
      icon="import"
      width={560}
      onClose={onClose}
      footer={
        found && (
          <>
            <button onClick={() => setFound(null)}>Voltar</button>
            <button className="primary" disabled={busy || chosen.size === 0} onClick={commit}>
              Importar {chosen.size}
            </button>
          </>
        )
      }
    >
      {error && <p className="form-error">{error}</p>}
      {!found ? (
        <div className="stack">
          {sources.map((s) => (
            <button key={s.format} className="option" onClick={() => read(s)}>
              <IconAvatar icon={s.icon} />
              <span className="two-lines">
                <strong>{s.title}</strong>
                <small>{s.hint}</small>
              </span>
            </button>
          ))}
        </div>
      ) : (
        <ul className="pick-list tall">
          {found.map((c, i) => (
            <li key={i}>
              <label>
                <input type="checkbox" checked={chosen.has(i)} onChange={() => toggle(i)} />
                <span className="two-lines">
                  <strong>{c.draft.label || c.draft.hostname}</strong>
                  <small className="mono">{hostAddress(c.draft)}</small>
                </span>
                <span className="chips">
                  {c.draft.group && <span className="chip">{c.draft.group}</span>}
                  {c.jumps.length > 0 && <span className="chip">via {c.jumps.join(" → ")}</span>}
                  {c.duplicate && <span className="chip warn">já existe</span>}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </Modal>
  );
}
