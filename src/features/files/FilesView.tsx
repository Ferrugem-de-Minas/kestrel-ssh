import { tr } from "../../lib/i18n";
import { useState } from "react";
import { HostAvatar, IconAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { openMenuBelow, SearchInput, type MenuItem } from "../../components/Menu";
import { matches } from "../../lib/format";
import { hostAddress } from "../../lib/hostColor";
import { useFiles, type SideId } from "../../state/filesStore";
import { useHosts } from "../../state/hostsStore";
import { transfer, type Place } from "../../state/transfersStore";
import { useUi } from "../../state/uiStore";
import { confirmOverwrite } from "./confirmOverwrite";
import { FilePane, type DropRequest } from "./FilePane";
import { TransferList } from "./TransferList";

/** Dois lados, cada um neste computador ou num host. Só é montada na primeira visita. */
export function FilesView({ visible }: { visible: boolean }) {
  const [opened, setOpened] = useState(visible);
  if (visible && !opened) setOpened(true);
  const [paths, setPaths] = useState<Record<SideId, string>>({ left: "", right: "" });
  const [versions, setVersions] = useState<Record<SideId, number>>({ left: 0, right: 0 });
  if (!opened) return null;

  const copy = async (from: SideId, files: string[], to: SideId, dest = paths[to]) => {
    const sides = useFiles.getState();
    const target = sides[to];
    if (target.kind === "none" || target.status !== "ready" || !dest) {
      useUi.getState().notify(tr("Escolha um destino no outro lado.", "Choose a destination on the other side."), "error");
      return;
    }
    const place = (side: SideId): Place => ({ endpoint: sides[side].sessionId, name: sides[side].name });
    if (!(await confirmOverwrite(target.sessionId, dest, files))) return;
    await transfer(place(from), files, place(to), dest);
    setVersions((v) => ({ ...v, [to]: v[to] + 1 }));
  };

  return (
    <main className="files-view" hidden={!visible}>
      <div className="file-sides">
        {(["left", "right"] as const).map((side) => (
          <FileSide
            key={side}
            side={side}
            version={versions[side]}
            onPath={(p) => setPaths((x) => ({ ...x, [side]: p }))}
            onSend={(files) => copy(side, files, side === "left" ? "right" : "left")}
            onDrop={(d) => d.from !== side && copy(d.from as SideId, d.paths, side, d.dest)}
          />
        ))}
      </div>
      <TransferList />
    </main>
  );
}

interface SideProps {
  side: SideId;
  version: number;
  onPath: (path: string) => void;
  onSend: (files: string[]) => void;
  onDrop: (d: DropRequest) => void;
}

function FileSide({ side, version, onPath, onSend, onDrop }: SideProps) {
  const s = useFiles((f) => f[side]);
  const { openLocal, connect, choose } = useFiles.getState();
  const host = useHosts((h) => h.hosts.find((x) => x.id === s.hostId));
  const places = (): MenuItem[] => [
    { label: tr("Este computador", "This computer"), icon: "laptop", onSelect: () => openLocal(side) },
    { label: tr("Escolher host…", "Choose host…"), icon: "server", onSelect: () => choose(side) },
  ];

  return (
    <section className="file-side" aria-label={s.name}>
      <header className="file-side-header">
        <button className="ghost" onClick={(e) => openMenuBelow(e, places())}>
          {host ? <HostAvatar host={host} size={22} /> : <Icon name={s.kind === "local" ? "laptop" : "server"} size={16} />}
          <strong>{s.name}</strong>
          <Icon name="down" size={13} />
        </button>
      </header>
      {s.kind === "none" && <HostChooser side={side} />}
      {s.kind !== "none" && s.status === "connecting" && <p className="none">{tr("Conectando a ", "Connecting to ")}{s.name}…</p>}
      {s.kind !== "none" && s.status === "error" && (
        <div className="empty-state">
          <Icon name="alert" size={26} />
          <p>{s.error}</p>
          <button onClick={() => host && connect(side, host)}>
            <Icon name="refresh" size={14} />{tr(" Tentar de novo", " Try again")}
          </button>
        </div>
      )}
      {s.kind !== "none" && s.status === "ready" && (
        <FilePane
          key={s.sessionId ?? "local"}
          endpoint={s.sessionId}
          name={s.name}
          side={side}
          version={version}
          onPath={onPath}
          onSend={onSend}
          onDropFiles={onDrop}
        />
      )}
    </section>
  );
}

function HostChooser({ side }: { side: SideId }) {
  const hosts = useHosts((s) => s.hosts).filter((h) => h.protocol !== "telnet");
  const [filter, setFilter] = useState("");
  return (
    <div className="host-chooser">
      <SearchInput value={filter} onChange={setFilter} placeholder={tr("Buscar host", "Search hosts")} />
      {hosts
        .filter((h) => matches(filter, h.label, h.hostname, h.group, ...h.tags))
        .map((h) => (
          <button key={h.id} className="option" onClick={() => useFiles.getState().connect(side, h)}>
            <HostAvatar host={h} size={30} />
            <span className="two-lines">
              <strong>{h.label}</strong>
              <small className="mono">{hostAddress(h)}</small>
            </span>
          </button>
        ))}
      {hosts.length === 0 && (
        <button className="option" onClick={() => useUi.getState().go("hosts")}>
          <IconAvatar icon="plus" size={30} />
          <span className="two-lines">
            <strong>{tr("Nenhum host salvo", "No saved hosts")}</strong>
            <small>{tr("Adicione um no cofre", "Add one in the vault")}</small>
          </span>
        </button>
      )}
    </div>
  );
}
