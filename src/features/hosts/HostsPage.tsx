import { tr } from "../../lib/i18n";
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
    { label: tr("Novo grupo", "New group"), icon: "folderPlus", onSelect: () => edit({ type: "group", parent: current }) },
    { label: tr("Importar…", "Import…"), icon: "import", onSelect: () => setModal("import") },
  ];

  if (loaded && hosts.length === 0 && groups.length === 0) {
    return (
      <>
        <div className="first-run">
          <Logo size={72} />
          <h1>{tr("Seu primeiro pouso", "Your first landing")}</h1>
          <p>{tr("Salve um servidor para conectar com um clique, ou traga os que você já usa em outro programa.", "Save a server to connect with one click, or bring in the ones you already use in another program.")}</p>
          <div className="row">
            <button className="primary large" onClick={() => edit({ type: "host" })}>
              <Icon name="plus" />{tr(" Adicionar host", " Add host")}
            </button>
            <button className="large" onClick={() => setModal("import")}>
              <Icon name="import" />{tr(" Importar hosts", " Import hosts")}
            </button>
            <button className="large" onClick={openLocal}>
              <Icon name="laptop" />{tr(" Terminal local", " Local terminal")}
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
            placeholder={tr("Buscar host ou usuário@servidor", "Search hosts or user@server")}
            aria-label={tr("Buscar host ou usuário@servidor", "Search hosts or user@server")}
            spellCheck={false}
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            onKeyDown={onSearchKey}
          />
          {quick && (
            <button className="primary small" onClick={() => openQuick(quick)}>
              {tr("Conectar", "Connect")}
            </button>
          )}
        </div>
        <span className="split-button">
          <button className="primary" onClick={() => edit({ type: "host", group: current })}>
            <Icon name="plus" size={15} />{tr(" Novo host", " New host")}
          </button>
          <button className="primary" aria-label={tr("Mais opções de criação", "More creation options")} onClick={(e) => openMenuBelow(e, newItems)}>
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
        <nav className="crumbs" aria-label={tr("Grupo", "Group")}>
          <button disabled={!current} onClick={() => setGroup(null)}>
            {tr("Todos os hosts", "All hosts")}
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
          title={tr("Mudar a ordem", "Change the order")}
        >
          {hostSort === "name" ? tr("Por nome", "By name") : tr("Mais recentes", "Most recent")}
        </button>
        <Segmented
          label={tr("Visualização", "View")}
          iconsOnly
          value={hostView}
          onChange={(v) => set({ hostView: v })}
          options={[
            { value: "grid", label: tr("Grade", "Grid"), icon: "grid" },
            { value: "list", label: tr("Lista", "List"), icon: "list" },
          ]}
        />
      </div>

      {!searching && childGroups.length > 0 && (
        <section>
          <h2 className="section-title">{tr("Grupos", "Groups")}</h2>
          <div className="cards">
            {childGroups.map((p) => (
              <GroupCard key={p} path={p} hosts={hosts.filter((h) => inGroup(h.group, p))} onOpen={() => setGroup(p)} />
            ))}
          </div>
        </section>
      )}

      <section>
        {(childGroups.length > 0 || searching) && visible.length > 0 && (
          <h2 className="section-title">{searching ? plural(visible.length, tr("resultado", "result"), tr("resultados", "results")) : "Hosts"}</h2>
        )}
        <div className={hostView === "grid" ? "cards" : "card-list"}>
          {visible.map((h) => (
            <HostCard key={h.id} host={h} showGroup={searching} />
          ))}
        </div>
        {visible.length === 0 && searching && (
          <p className="none">
            {quick ? tr(`Aperte Enter para conectar a ${quickLabel(quick)} sem salvar.`, `Press Enter to connect to ${quickLabel(quick)} without saving.`) : tr("Nenhum host combina com a busca.", "No hosts match your search.")}
          </p>
        )}
        {visible.length === 0 && !searching && childGroups.length === 0 && (
          <p className="none">{tr("Este grupo está vazio.", "This group is empty.")}</p>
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
      label: tr(`Conectar em todos (${hosts.length})`, `Connect to all (${hosts.length})`),
      icon: "terminal",
      disabled: hosts.length === 0,
      onSelect: async () => {
        const many = hosts.length > 8;
        if (many && !(await dialogs.confirm(tr("Conectar em todos", "Connect to all"), tr(`Abrir ${hosts.length} conexões de uma vez?`, `Open ${hosts.length} connections at once?`)))) return;
        openTogether(hosts, name);
      },
    },
    { label: tr("Novo host aqui", "New host here"), icon: "plus", onSelect: () => edit({ type: "host", group: path }) },
    { label: tr("Editar grupo", "Edit group"), icon: "edit", onSelect: () => edit({ type: "group", path }) },
    "separator",
    {
      label: tr("Apagar grupo", "Delete group"),
      icon: "trash",
      danger: true,
      onSelect: async () => {
        const ok = await dialogs.confirm(tr("Apagar grupo", "Delete group"), tr(`Apagar "${path}"? Os hosts dele não são apagados: sobem um nível.`, `Delete "${path}"? Its hosts are not deleted: they move up one level.`), {
          danger: true,
          confirmLabel: tr("Apagar grupo", "Delete group"),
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
      <MoreButton label={tr(`Opções de ${name}`, `Options for ${name}`)} items={items} />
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
      { label: tr("Conectar", "Connect"), icon: "terminal", onSelect: () => openHost(host) },
      ...(tab
        ? [
            {
              label: tr("Abrir ao lado do último terminal", "Open next to the last terminal"),
              icon: "split" as const,
              onSelect: () => {
                activate(tab.id);
                splitWithHost(tab.id, host);
              },
            },
          ]
        : []),
      { label: tr("Abrir arquivos", "Open files"), icon: "folder", disabled: host.protocol === "telnet", onSelect: () => openHostFiles(host) },
      "separator",
      {
        label: host.favorite ? tr("Tirar dos favoritos", "Remove from favorites") : tr("Favoritar", "Add to favorites"),
        icon: "star",
        onSelect: () => attempt(() => save(host.id, { ...toDraft(host), favorite: !host.favorite }, keep)),
      },
      { label: tr("Editar", "Edit"), icon: "edit", onSelect: () => edit({ type: "host", id: host.id }) },
      {
        label: tr("Duplicar", "Duplicate"),
        icon: "copy",
        onSelect: () =>
          attempt(
            () => save(null, { ...toDraft(host), label: tr(`${host.label} (cópia)`, `${host.label} (copy)`), favorite: false }, keep),
            host.hasSavedSecret ? tr("Host duplicado. A senha não é copiada.", "Host duplicated. The password is not copied.") : tr("Host duplicado.", "Host duplicated."),
          ),
      },
      {
        label: tr("Copiar endereço", "Copy address"),
        icon: "link",
        onSelect: () => void navigator.clipboard.writeText(hostAddress(host)).then(() => notify(tr("Endereço copiado.", "Address copied."))),
      },
      "separator",
      {
        label: tr("Apagar", "Delete"),
        icon: "trash",
        danger: true,
        onSelect: async () => {
          const ok = await dialogs.confirm(
            tr("Apagar host", "Delete host"),
            tr(`Apagar "${host.label}"? A senha guardada no cofre também será apagada.`, `Delete "${host.label}"? The password saved in the vault will also be deleted.`),
            { danger: true, confirmLabel: tr("Apagar", "Delete") },
          );
          if (ok) attempt(() => remove(host.id), tr(`"${host.label}" foi apagado.`, `"${host.label}" was deleted.`));
        },
      },
    ];
  };

  const chips = [host.protocol !== "ssh" && host.protocol.toUpperCase(), osName(host.os), ...host.tags].filter(Boolean);
  return (
    <div className="card" onContextMenu={(e) => openMenu(e, items())}>
      <button className="card-main" onClick={() => openHost(host)} title={tr(`Conectar a ${host.label}`, `Connect to ${host.label}`)}>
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
        <span className="card-when">{host.lastConnectedAt ? formatDate(host.lastConnectedAt) : tr("nunca usado", "never used")}</span>
      </button>
      <MoreButton label={tr(`Opções de ${host.label}`, `Options for ${host.label}`)} items={items} />
    </div>
  );
}
