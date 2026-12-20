import { tr } from "../../lib/i18n";
import { useEffect, useState } from "react";
import { errorMessage } from "../../api/errors";
import { knownHostsApi } from "../../api/knownHosts";
import type { KnownHost } from "../../api/types";
import { IconAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { Empty, PageHeader, SearchInput } from "../../components/Menu";
import { matches, plural } from "../../lib/format";
import { dialogs } from "../../state/dialogsStore";
import { useUi } from "../../state/uiStore";

export function KnownHostsPage() {
  const [list, setList] = useState<KnownHost[] | null>(null);
  const [filter, setFilter] = useState("");
  const notify = useUi((s) => s.notify);
  const fail = (e: unknown) => notify(errorMessage(e), "error");
  const load = () => knownHostsApi.list().then(setList, fail);

  useEffect(() => {
    load();
  }, []);

  const importKeys = () =>
    knownHostsApi.import().then((n) => {
      notify(n ? plural(n, tr("chave importada.", "key imported."), tr("chaves importadas.", "keys imported.")) : tr("Nenhuma chave nova em ~/.ssh/known_hosts.", "No new keys in ~/.ssh/known_hosts."));
      load();
    }, fail);

  const forget = async (k: KnownHost) => {
    const ok = await dialogs.confirm(
      tr("Esquecer chave", "Forget key"),
      tr(`Esquecer a chave de ${k.pattern}? Na próxima conexão você terá de confirmar a chave de novo.`, `Forget the key for ${k.pattern}? You will have to confirm the key again on the next connection.`),
      { danger: true, confirmLabel: tr("Esquecer", "Forget") },
    );
    if (ok) knownHostsApi.forget(k.pattern, k.key.fingerprint).then(load, fail);
  };

  const visible = list?.filter((k) => matches(filter, k.pattern, k.key.fingerprint)) ?? [];
  return (
    <>
      <PageHeader title={tr("Servidores conhecidos", "Known servers")} hint={tr("Chaves que você aprovou. Se uma mudar, a conexão é bloqueada.", "Keys you approved. If one changes, the connection is blocked.")}>
        {!!list?.length && <SearchInput value={filter} onChange={setFilter} placeholder={tr("Buscar servidor", "Search servers")} />}
        <button onClick={importKeys}>
          <Icon name="import" size={15} />{tr(" Importar do OpenSSH", " Import from OpenSSH")}
        </button>
      </PageHeader>
      {list?.length === 0 && (
        <Empty icon="shield" title={tr("Nenhum servidor aprovado ainda", "No approved servers yet")}>
          <p>{tr("A chave de um servidor aparece aqui depois da primeira conexão.", "A server's key appears here after the first connection.")}</p>
        </Empty>
      )}
      <div className="card-list">
        {visible.map((k) => (
          <div key={k.pattern + k.key.fingerprint} className="card">
            <IconAvatar icon="shield" />
            <span className="two-lines grow">
              <strong>{k.pattern}</strong>
              <small className="mono">{k.key.fingerprint}</small>
            </span>
            <span className="chip">{k.key.algorithm.replace("ssh-", "")}</span>
            <button className="icon-btn danger" onClick={() => forget(k)} aria-label={tr(`Esquecer ${k.pattern}`, `Forget ${k.pattern}`)} title={tr("Esquecer", "Forget")}>
              <Icon name="trash" size={15} />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
