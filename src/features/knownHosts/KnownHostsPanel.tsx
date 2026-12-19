import { useEffect, useState } from "react";
import { errorMessage } from "../../api/errors";
import { knownHostsApi } from "../../api/knownHosts";
import type { KnownHost } from "../../api/types";
import { Icon } from "../../components/Icon";
import { dialogs } from "../../state/dialogsStore";
import { useUi } from "../../state/uiStore";

export function KnownHostsPanel() {
  const [list, setList] = useState<KnownHost[]>([]);
  const [error, setError] = useState<string | null>(null);
  const notify = useUi((s) => s.notify);

  const load = () =>
    knownHostsApi
      .list()
      .then(setList)
      .catch((e) => setError(errorMessage(e)));

  useEffect(() => {
    load();
  }, []);

  const forget = async (k: KnownHost) => {
    const ok = await dialogs.confirm(
      "Esquecer chave",
      `Esquecer a chave de ${k.pattern}? Na próxima conexão você terá de confirmar a chave de novo.`,
      { danger: true, confirmLabel: "Esquecer" },
    );
    if (!ok) return;
    try {
      await knownHostsApi.forget(k.pattern, k.key.fingerprint);
      notify(`Chave de ${k.pattern} removida.`);
      load();
    } catch (e) {
      notify(errorMessage(e), "error");
    }
  };

  return (
    <div className="known-hosts">
      <p className="hint">Chaves de servidor que você aprovou. Uma chave que mudar bloqueia a conexão.</p>
      {error && <p className="form-error">{error}</p>}
      <ul>
        {list.map((k) => (
          <li key={k.pattern + k.key.fingerprint} className="known-host">
            <span className="kh-icon">
              <Icon name="shield" size={15} />
            </span>
            <div>
              <strong>{k.pattern}</strong>
              <span className="kh-alg">{k.key.algorithm}</span>
              <code>{k.key.fingerprint}</code>
            </div>
            <button className="icon-btn danger" onClick={() => forget(k)} aria-label={`Esquecer ${k.pattern}`}>
              <Icon name="trash" size={14} />
            </button>
          </li>
        ))}
        {list.length === 0 && !error && (
          <li className="panel-empty">
            <Icon name="shield" size={22} />
            <p>Nenhum servidor aprovado ainda.</p>
          </li>
        )}
      </ul>
    </div>
  );
}
