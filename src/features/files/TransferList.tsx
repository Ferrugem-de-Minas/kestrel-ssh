import { tr } from "../../lib/i18n";
import { filesApi } from "../../api/files";
import { Icon } from "../../components/Icon";
import { formatSize } from "../../lib/format";
import { useTransfers, type Transfer } from "../../state/transfersStore";

/** Transferências em andamento e as já terminadas. Some quando não há nenhuma. */
export function TransferList() {
  const { transfers, clear } = useTransfers();
  if (transfers.length === 0) return null;
  return (
    <section className="transfers" aria-label={tr("Transferências", "Transfers")}>
      <header>
        <h3>{tr("Transferências", "Transfers")}</h3>
        <button className="ghost small" onClick={clear}>
          {tr("Limpar terminadas", "Clear finished")}
        </button>
      </header>
      <ul>
        {transfers.map((t) => (
          <Row key={t.id} transfer={t} />
        ))}
      </ul>
    </section>
  );
}

function detailOf({ status, error, progress: p }: Transfer) {
  if (status === "done") return tr("Concluída", "Done");
  if (status === "cancelled") return tr("Cancelada", "Canceled");
  if (status === "error") return error;
  if (!p) return tr("Preparando…", "Preparing…");
  const files = p.filesTotal > 1 ? tr(` · ${p.filesDone}/${p.filesTotal} arquivos`, ` · ${p.filesDone}/${p.filesTotal} files`) : "";
  return tr(`${formatSize(p.transferred)} de ${formatSize(p.total)}`, `${formatSize(p.transferred)} of ${formatSize(p.total)}`) + files;
}

function Row({ transfer: t }: { transfer: Transfer }) {
  const running = t.status === "running";
  return (
    <li className={t.status}>
      <Icon name={t.status === "done" ? "check" : t.status === "error" ? "alert" : "tunnel"} size={14} />
      <span className="two-lines grow">
        <strong>{t.title}</strong>
        <small>
          {t.route} · {detailOf(t)}
        </small>
        {running && <progress value={t.progress?.total ? t.progress.transferred / t.progress.total : 0} max={1} aria-label={t.title} />}
      </span>
      {running && (
        <button className="icon-btn" aria-label={tr(`Cancelar ${t.title}`, `Cancel ${t.title}`)} title={tr("Cancelar", "Cancel")} onClick={() => filesApi.cancel(t.id)}>
          <Icon name="x" size={13} />
        </button>
      )}
    </li>
  );
}
