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

const day = (s: number) => new Date(s * 1000).toLocaleDateString("pt-BR", { weekday: "long", day: "numeric", month: "long" });
const time = (s: number) => new Date(s * 1000).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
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
    const ok = await dialogs.confirm("Limpar histórico", "Apagar o histórico e as gravações? Os itens marcados ficam.", {
      danger: true,
      confirmLabel: "Limpar",
    });
    if (ok) logsApi.clear().then(load, fail);
  };

  const visible = (logs ?? []).filter(
    (l) =>
      matches(query, l.title, l.address, l.protocol) &&
      (filter === "all" || (filter === "saved" ? l.bookmarked : l.status === "failed")),
  );
  const hint = recording ? (
    "A saída dos terminais está sendo gravada neste computador."
  ) : (
    <>
      Só as conexões são registradas.{" "}
      <button className="link" onClick={() => useUi.getState().go("settings")}>
        Gravar também a saída dos terminais
      </button>
    </>
  );

  return (
    <>
      <PageHeader title="Histórico" hint={hint}>
        {!!logs?.length && (
          <>
            <SearchInput value={query} onChange={setQuery} placeholder="Buscar conexão" />
            <Segmented
              label="Filtro"
              value={filter}
              onChange={setFilter}
              options={[
                { value: "all", label: "Todas" },
                { value: "saved", label: "Marcadas" },
                { value: "failed", label: "Falhas" },
              ]}
            />
            <button onClick={clear}>Limpar</button>
          </>
        )}
      </PageHeader>
      {logs?.length === 0 && (
        <Empty icon="clock" title="Nenhuma conexão ainda">
          <p>As conexões que você abrir aparecem aqui, com horário e duração.</p>
        </Empty>
      )}
      {!!logs?.length && visible.length === 0 && <p className="none">Nada encontrado com este filtro.</p>}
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
  if (l.status === "active") return "conectado agora";
  if (l.status === "failed") return l.error;
  return l.endedAt ? formatDuration(l.endedAt - l.startedAt) : "encerrada";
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
          <Icon name="eye" size={14} /> Ver saída
        </button>
      )}
      {host && (
        <button className="icon-btn" title="Conectar de novo" aria-label={`Conectar a ${l.title}`} onClick={() => openHost(host)}>
          <Icon name="terminal" size={15} />
        </button>
      )}
      <button
        className={`icon-btn ${l.bookmarked ? "starred" : ""}`}
        aria-pressed={l.bookmarked}
        aria-label="Marcar"
        title="Marcar"
        onClick={() => logsApi.bookmark(l.id, !l.bookmarked).then(onChange, fail)}
      >
        <Icon name="star" size={15} filled={l.bookmarked} />
      </button>
      <button
        className="icon-btn danger"
        aria-label={`Apagar o registro de ${l.title}`}
        title="Apagar"
        disabled={l.status === "active"}
        onClick={() => logsApi.remove(l.id).then(onChange, fail)}
      >
        <Icon name="trash" size={15} />
      </button>
    </div>
  );
}
