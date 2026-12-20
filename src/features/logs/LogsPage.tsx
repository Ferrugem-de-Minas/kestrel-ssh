import { locale, tr } from "../../lib/i18n";
import { useEffect, useState } from "react";
import { errorMessage } from "../../api/errors";
import type { LogEntry } from "../../api/types";
import { logsApi } from "../../api/vault";
import { Segmented } from "../../components/fields";
import { HostAvatar, IconAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { Empty, PageHeader, SearchInput } from "../../components/Menu";
import { formatDuration, matches } from "../../lib/format";
import { openHost } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { useHosts } from "../../state/hostsStore";
import { useSettings } from "../../state/settingsStore";
import { useUi } from "../../state/uiStore";
import { RecordingViewer } from "./RecordingViewer";

const day = (s: number) => new Date(s * 1000).toLocaleDateString(locale, { weekday: "long", day: "numeric", month: "long" });
const time = (s: number) => new Date(s * 1000).toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit" });
const fail = (e: unknown) => useUi.getState().notify(errorMessage(e), "error");

type Filter = "all" | "saved" | "failed";

export function LogsPage() {
  const [logs, setLogs] = useState<LogEntry[] | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [viewing, setViewing] = useState<LogEntry | null>(null);
  const recording = useSettings((s) => s.recordSessions);
  const load = () => logsApi.list().then(setLogs, fail);

  useEffect(() => {
    load();
  }, []);

  const clear = async () => {
    const ok = await dialogs.confirm(tr("Limpar histórico", "Clear history"), tr("Apagar o histórico e as gravações? Os itens marcados ficam.", "Delete the history and the recordings? Starred items are kept."), {
      danger: true,
      confirmLabel: tr("Limpar", "Clear"),
    });
    if (ok) logsApi.clear().then(load, fail);
  };

  const visible = (logs ?? []).filter(
    (l) =>
      matches(query, l.title, l.address, l.protocol) &&
      (filter === "all" || (filter === "saved" ? l.bookmarked : l.status === "failed")),
  );
  const hint = recording ? (
    tr("A saída dos terminais está sendo gravada neste computador.", "Terminal output is being recorded on this computer.")
  ) : (
    <>
      {tr("Só as conexões são registradas.", "Only connections are logged.")}{" "}
      <button className="link" onClick={() => useUi.getState().go("settings")}>
        {tr("Gravar também a saída dos terminais", "Also record terminal output")}
      </button>
    </>
  );

  return (
    <>
      <PageHeader title={tr("Histórico", "History")} hint={hint}>
        {!!logs?.length && (
          <>
            <SearchInput value={query} onChange={setQuery} placeholder={tr("Buscar conexão", "Search connections")} />
            <Segmented
              label={tr("Filtro", "Filter")}
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: tr("Todas", "All") },
                { value: "saved", label: tr("Marcadas", "Starred") },
                { value: "failed", label: tr("Falhas", "Failed") },
              ]}
            />
            <button onClick={clear}>{tr("Limpar", "Clear")}</button>
          </>
        )}
      </PageHeader>
      {logs?.length === 0 && (
        <Empty icon="clock" title={tr("Nenhuma conexão ainda", "No connections yet")}>
          <p>{tr("As conexões que você abrir aparecem aqui, com horário e duração.", "The connections you open appear here, with time and duration.")}</p>
        </Empty>
      )}
      {!!logs?.length && visible.length === 0 && <p className="none">{tr("Nada encontrado com este filtro.", "Nothing found with this filter.")}</p>}
      <div className="card-list">
        {visible.map((l, i) => (
          <div key={l.id}>
            {day(l.startedAt) !== (visible[i - 1] && day(visible[i - 1].startedAt)) && <h2 className="section-title">{day(l.startedAt)}</h2>}
            <LogRow log={l} onChange={load} onView={() => setViewing(l)} />
          </div>
        ))}
      </div>
      {viewing && (
        <RecordingViewer
          id={viewing.id}
          title={`${viewing.title} · ${day(viewing.startedAt)}, ${time(viewing.startedAt)}`}
          onClose={() => setViewing(null)}
        />
      )}
    </>
  );
}

function resultOf(l: LogEntry) {
  if (l.status === "active") return tr("conectado agora", "connected now");
  if (l.status === "failed") return l.error;
  return l.endedAt ? formatDuration(l.endedAt - l.startedAt) : tr("encerrada", "ended");
}

function LogRow({ log: l, onChange, onView }: { log: LogEntry; onChange: () => void; onView: () => void }) {
  const host = useHosts((s) => s.hosts.find((h) => h.id === l.hostId));
  return (
    <div className="card">
      {host ? <HostAvatar host={host} live={l.status === "active"} /> : <IconAvatar icon={l.protocol === "local" ? "laptop" : "terminal"} />}
      <span className="two-lines grow">
        <strong>{l.title}</strong>
        <small className="mono">{l.address}</small>
      </span>
      <span className={`log-result ${l.status}`} title={l.error ?? undefined}>
        {resultOf(l)}
      </span>
      <span className="card-when">{time(l.startedAt)}</span>
      {l.hasRecording && (
        <button className="small" onClick={onView}>
          <Icon name="eye" size={14} />{tr(" Ver saída", " View output")}
        </button>
      )}
      {host && (
        <button className="icon-btn" title={tr("Conectar de novo", "Connect again")} aria-label={tr(`Conectar a ${l.title}`, `Connect to ${l.title}`)} onClick={() => openHost(host)}>
          <Icon name="terminal" size={15} />
        </button>
      )}
      <button
        className={`icon-btn ${l.bookmarked ? "starred" : ""}`}
        aria-pressed={l.bookmarked}
        aria-label={tr("Marcar", "Star")}
        title={tr("Marcar", "Star")}
        onClick={() => logsApi.bookmark(l.id, !l.bookmarked).then(onChange, fail)}
      >
        <Icon name="star" size={15} filled={l.bookmarked} />
      </button>
      <button
        className="icon-btn danger"
        aria-label={tr(`Apagar o registro de ${l.title}`, `Delete the entry for ${l.title}`)}
        title={tr("Apagar", "Delete")}
        disabled={l.status === "active"}
        onClick={() => logsApi.remove(l.id).then(onChange, fail)}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  );
}
