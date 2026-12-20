import { useMemo, useState, type KeyboardEvent } from "react";
import { errorMessage } from "../../api/errors";
import type { Host } from "../../api/types";
import { Segmented } from "../../components/fields";
import { HostAvatar, IconAvatar } from "../../components/HostAvatar";
import { Icon } from "../../components/Icon";
import { Logo } from "../../components/Logo";
import { MoreButton, openMenu, openMenuBelow, type MenuItem } from "../../components/Menu";
import { formatDate, matches, plural } from "../../lib/format";
import { hostAddress, osName } from "../../lib/hostColor";
import { parseQuickConnect, quickLabel } from "../../lib/quickConnect";
import { openHost, openLocal, openQuick, openTogether, splitWithHost } from "../../services/connectFlow";
import { dialogs } from "../../state/dialogsStore";
import { openHostFiles } from "../../state/filesStore";
import { allGroupPaths, inGroup, toDraft, useHosts } from "../../state/hostsStore";
import { useSettings } from "../../state/settingsStore";
import { paneHostId, useTabs } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";
import { ImportDialog } from "./ImportDialog";
import { SerialDialog } from "./SerialDialog";

export function HostsPage() {
  const { hosts, groups, loaded } = useHosts();
  const { hostView, hostSort, set } = useSettings();
  const edit = useUi((s) => s.edit);
  const [filter, setFilter] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const [tags, setTags] = useState<string[]>([]);
  const [modal, setModal] = useState<"import" | "serial" | null>(null);

  const paths = useMemo(() => allGroupPaths(hosts, groups), [hosts, groups]);
  const allTags = useMemo(() => [...new Set(hosts.flatMap((h) => h.tags))].sort(), [hosts]);
  // O grupo aberto pode ter sido renomeado ou apagado.
  const current = group && paths.includes(group) ? group : null;
  const searching = filter.trim() !== "" || tags.length > 0;
  const quick = parseQuickConnect(filter);

  const visible = useMemo(() => {
    const list = hosts.filter(
      (h) =>
        (searching ? !current || inGroup(h.group, current) : (h.group ?? null) === current) &&
        tags.every((t) => h.tags.includes(t)) &&
        matches(filter, h.label, h.hostname, h.username, h.group, h.notes, osName(h.os), ...h.tags),
    );
    const byName = (a: Host, b: Host) => a.label.localeCompare(b.label);
    const byUse = (a: Host, b: Host) => (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0) || byName(a, b);
    const sorted = list.sort(hostSort === "recent" ? byUse : byName);
    return sorted.sort((a, b) => Number(b.favorite) - Number(a.favorite));
  }, [hosts, current, filter, tags, searching, hostSort]);

  const childGroups = paths.filter((p) => {
    const parent = p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : null;
    return parent === current;
  });

  const onSearchKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") setFilter("");
    if (e.key !== "Enter") return;
    if (quick && !visible.length) openQuick(quick);
    else if (filter && visible[0]) openHost(visible[0]);
  };

  const newItems: MenuItem[] = [
    { label: "Novo grupo", icon: "folderPlus", onSelect: () => edit({ type: "group", parent: current }) },
    { label: "Importar…", icon: "import", onSelect: () => setModal("import") },
  ];

  if (loaded && hosts.length === 0 && groups.length === 0) {
    return (
      <>
        <div className="first-run">
          <Logo size={72} />
          <h1>Seu primeiro pouso</h1>
          <p>Salve um servidor para conectar com um clique, ou traga os que você já usa em outro programa.</p>
          <div className="row">
            <button className="primary large" onClick={() => edit({ type: "host" })}>
              <Icon name="plus" /> Adicionar host
            </button>
            <button className="large" onClick={() => setModal("import")}>
              <Icon name="import" /> Importar hosts
            </button>
            <button className="large" onClick={openLocal}>
              <Icon name="laptop" /> Terminal local
            </button>
          </div>
        </div>
        {modal === "import" && <ImportDialog onClose={() => setModal(null)} />}
      </>
    );
  }

  return (
    <>
      <div className="host-bar">
        <div className="search big">
          <Icon name="search" size={17} />
          <input
            id="host-search"
            autoFocus
            placeholder="Buscar host ou usuário@servidor"
            aria-label="Buscar host ou usuário@servidor"
            spellCheck={false}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={onSearchKey}
          />
          {quick && (
            <button className="primary small" onClick={() => openQuick(quick)}>
              Conectar
            </button>
          )}
        </div>
        <span className="split-button">
          <button className="primary" onClick={() => edit({ type: "host", group: current })}>
            <Icon name="plus" size={15} /> Novo host
          </button>
          <button className="primary" aria-label="Mais opções de criação" onClick={(e) => openMenuBelow(e, newItems)}>
            <Icon name="down" size={14} />
          </button>
        </span>
        <button onClick={openLocal}>
          <Icon name="laptop" size={15} /> Terminal
        </button>
        <button onClick={() => setModal("serial")}>
          <Icon name="plug" size={15} /> Serial
        </button>
      </div>

      <div className="host-filters">
        <nav className="crumbs" aria-label="Grupo">
          <button disabled={!current} onClick={() => setGroup(null)}>
            Todos os hosts
          </button>
          {current?.split("/").map((name, i, all) => {
            const path = all.slice(0, i + 1).join("/");
            return (
              <span key={path}>
                <Icon name="chevron" size={12} />
                <button disabled={path === current} onClick={() => setGroup(path)}>
                  {name}
                </button>
              </span>
            );
          })}
        </nav>
        <div className="tag-filter">
          {allTags.map((t) => (
            <button
              key={t}
              className="tag"
              aria-pressed={tags.includes(t)}
              onClick={() => setTags(tags.includes(t) ? tags.filter((x) => x !== t) : [...tags, t])}
            >
              {t}
            </button>
          ))}
        </div>
        <button
          className="ghost small"
          onClick={() => set({ hostSort: hostSort === "name" ? "recent" : "name" })}
          title="Mudar a ordem"
        >
          {hostSort === "name" ? "Por nome" : "Mais recentes"}
        </button>
        <Segmented
          label="Visualização"
          iconsOnly
          value={hostView}
          onChange={(v) => set({ hostView: v })}
          options={[
            { value: "grid", label: "Grade", icon: "grid" },
            { value: "list", label: "Lista", icon: "list" },
          ]}
        />
      </div>

      {!searching && childGroups.length > 0 && (
        <section>
          <h2 className="section-title">Grupos</h2>
          <div className="cards">
            {childGroups.map((p) => (
              <GroupCard key={p} path={p} hosts={hosts.filter((h) => inGroup(h.group, p))} onOpen={() => setGroup(p)} />
            ))}
          </div>
        </section>
      )}

      <section>
        {(childGroups.length > 0 || searching) && visible.length > 0 && (
          <h2 className="section-title">{searching ? plural(visible.length, "resultado", "resultados") : "Hosts"}</h2>
        )}
        <div className={hostView === "grid" ? "cards" : "card-list"}>
          {visible.map((h) => (
            <HostCard key={h.id} host={h} showGroup={searching} />
          ))}
        </div>
        {visible.length === 0 && searching && (
          <p className="none">
            {quick ? `Aperte Enter para conectar a ${quickLabel(quick)} sem salvar.` : "Nenhum host combina com a busca."}
          </p>
        )}
        {visible.length === 0 && !searching && childGroups.length === 0 && (
          <p className="none">Este grupo está vazio.</p>
        )}
      </section>

      {modal === "import" && <ImportDialog onClose={() => setModal(null)} />}
      {modal === "serial" && <SerialDialog onClose={() => setModal(null)} />}
    </>
  );
}

function GroupCard({ path, hosts, onOpen }: { path: string; hosts: Host[]; onOpen: () => void }) {
  const edit = useUi((s) => s.edit);
  const name = path.split("/").pop()!;

  const items = (): MenuItem[] => [
    {
      label: `Conectar em todos (${hosts.length})`,
      icon: "terminal",
      disabled: hosts.length === 0,
      onSelect: async () => {
        const many = hosts.length > 8;
        if (many && !(await dialogs.confirm("Conectar em todos", `Abrir ${hosts.length} conexões de uma vez?`))) return;
        openTogether(hosts, name);
      },
    },
    { label: "Novo host aqui", icon: "plus", onSelect: () => edit({ type: "host", group: path }) },
    { label: "Editar grupo", icon: "edit", onSelect: () => edit({ type: "group", path }) },
    "separator",
    {
      label: "Apagar grupo",
      icon: "trash",
      danger: true,
      onSelect: async () => {
        const ok = await dialogs.confirm("Apagar grupo", `Apagar "${path}"? Os hosts dele não são apagados: sobem um nível.`, {
          danger: true,
          confirmLabel: "Apagar grupo",
        });
        if (ok) await useHosts.getState().removeGroup(path).catch((e) => useUi.getState().notify(errorMessage(e), "error"));
      },
    },
  ];

  return (
    <div className="card" onContextMenu={(e) => openMenu(e, items())}>
      <button className="card-main" onClick={onOpen}>
        <IconAvatar icon="folder" tone="accent" />
        <span className="two-lines">
          <strong>{name}</strong>
          <small>{plural(hosts.length, "host", "hosts")}</small>
        </span>
      </button>
      <MoreButton label={`Opções de ${name}`} items={items} />
    </div>
  );
}

function HostCard({ host, showGroup }: { host: Host; showGroup: boolean }) {
  const { save, remove } = useHosts();
  const { edit, notify } = useUi();
  const live = useTabs(
    (s) => s.tabs.flatMap((t) => t.panes).filter((p) => p.status === "connected" && paneHostId(p) === host.id).length,
  );

  const attempt = (fn: () => Promise<unknown>, done?: string) =>
    fn().then(
      () => done && notify(done),
      (e) => notify(errorMessage(e), "error"),
    );
  const keep = { action: "keep" } as const;

  const items = (): MenuItem[] => {
    const { tabs, activeId, activate } = useTabs.getState();
    const tab = tabs.find((t) => t.id === activeId);
    return [
      { label: "Conectar", icon: "terminal", onSelect: () => openHost(host) },
      ...(tab
        ? [
            {
              label: "Abrir ao lado do último terminal",
              icon: "split" as const,
              onSelect: () => {
                activate(tab.id);
                splitWithHost(tab.id, host);
              },
            },
          ]
        : []),
      { label: "Abrir arquivos", icon: "folder", disabled: host.protocol === "telnet", onSelect: () => openHostFiles(host) },
      "separator",
      {
        label: host.favorite ? "Tirar dos favoritos" : "Favoritar",
        icon: "star",
        onSelect: () => attempt(() => save(host.id, { ...toDraft(host), favorite: !host.favorite }, keep)),
      },
      { label: "Editar", icon: "edit", onSelect: () => edit({ type: "host", id: host.id }) },
      {
        label: "Duplicar",
        icon: "copy",
        onSelect: () =>
          attempt(
            () => save(null, { ...toDraft(host), label: `${host.label} (cópia)`, favorite: false }, keep),
            host.hasSavedSecret ? "Host duplicado. A senha não é copiada." : "Host duplicado.",
          ),
      },
      {
        label: "Copiar endereço",
        icon: "link",
        onSelect: () => void navigator.clipboard.writeText(hostAddress(host)).then(() => notify("Endereço copiado.")),
      },
      "separator",
      {
        label: "Apagar",
        icon: "trash",
        danger: true,
        onSelect: async () => {
          const ok = await dialogs.confirm(
            "Apagar host",
            `Apagar "${host.label}"? A senha guardada no cofre também será apagada.`,
            { danger: true, confirmLabel: "Apagar" },
          );
          if (ok) attempt(() => remove(host.id), `"${host.label}" foi apagado.`);
        },
      },
    ];
  };

  const chips = [host.protocol !== "ssh" && host.protocol.toUpperCase(), osName(host.os), ...host.tags].filter(Boolean);
  return (
    <div className="card" onContextMenu={(e) => openMenu(e, items())}>
      <button className="card-main" onClick={() => openHost(host)} title={`Conectar a ${host.label}`}>
        <HostAvatar host={host} live={live > 0} />
        <span className="two-lines">
          <strong>
            {host.label}
            {host.favorite && <Icon name="star" size={12} filled />}
          </strong>
          <small className="mono">{hostAddress(host)}</small>
          {showGroup && host.group && <small>{host.group}</small>}
        </span>
        <span className="chips">
          {chips.slice(0, 3).map((c) => (
            <span key={String(c)} className="chip">
              {c}
            </span>
          ))}
        </span>
        <span className="card-when">{host.lastConnectedAt ? formatDate(host.lastConnectedAt) : "nunca usado"}</span>
      </button>
      <MoreButton label={`Opções de ${host.label}`} items={items} />
    </div>
  );
}
