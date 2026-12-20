import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { HostAvatar } from "../../components/HostAvatar";
import { Icon, type IconName } from "../../components/Icon";
import { matches } from "../../lib/format";
import { hostAddress } from "../../lib/hostColor";
import { parseQuickConnect, quickLabel } from "../../lib/quickConnect";
import { openHost, openLocal, openQuick, openWorkspace, runSnippetHere, runSnippetOnHosts } from "../../services/connectFlow";
import { openHostFiles } from "../../state/filesStore";
import { useHosts } from "../../state/hostsStore";
import { tabTitle, useTabs } from "../../state/tabsStore";
import { useUi, type VaultPage } from "../../state/uiStore";
import { useSnippets, useWorkspaces } from "../../state/vaultStores";

interface Entry {
  key: string;
  section: string;
  label: string;
  detail?: string;
  icon: ReactNode;
  run: () => void;
}

const go = (page: VaultPage) => () => useUi.getState().go(page);

const actions: { label: string; icon: IconName; run: () => void }[] = [
  { label: "Terminal local", icon: "laptop", run: openLocal },
  {
    label: "Novo host",
    icon: "plus",
    run: () => {
      useUi.getState().go("hosts");
      useUi.getState().edit({ type: "host" });
    },
  },
  { label: "Arquivos", icon: "folder", run: () => useUi.getState().show({ kind: "files" }) },
  { label: "Hosts", icon: "server", run: go("hosts") },
  { label: "Chaveiro", icon: "key", run: go("keychain") },
  { label: "Túneis", icon: "tunnel", run: go("tunnels") },
  { label: "Snippets", icon: "bolt", run: go("snippets") },
  { label: "Workspaces", icon: "grid", run: go("workspaces") },
  { label: "Servidores conhecidos", icon: "shield", run: go("knownHosts") },
  { label: "Histórico", icon: "clock", run: go("logs") },
  { label: "Ajustes", icon: "settings", run: go("settings") },
];

function useEntries(query: string): Entry[] {
  const hosts = useHosts((s) => s.hosts);
  const tabs = useTabs((s) => s.tabs);
  const inTab = useUi((s) => s.view.kind === "tab");
  const snippets = useSnippets((s) => s.snippets);
  const workspaces = useWorkspaces((s) => s.workspaces);

  return useMemo(() => {
    const out: Entry[] = [];
    const icon = (name: IconName) => <Icon name={name} size={16} />;
    const quick = parseQuickConnect(query);
    if (quick) {
      out.push({
        key: "quick",
        section: "Conexão rápida",
        label: `Conectar a ${quickLabel(quick)}`,
        detail: "sem salvar",
        icon: icon("arrowRight"),
        run: () => openQuick(quick),
      });
    }
    const limit = query ? 8 : 5;
    tabs
      .filter((t) => matches(query, tabTitle(t)))
      .slice(0, limit)
      .forEach((t) =>
        out.push({
          key: t.id,
          section: "Abertos",
          label: tabTitle(t),
          icon: icon("terminal"),
          run: () => useTabs.getState().activate(t.id),
        }),
      );
    const found = hosts
      .filter((h) => matches(query, h.label, h.hostname, h.username, h.group, ...h.tags))
      .sort((a, b) => Number(b.favorite) - Number(a.favorite) || (b.lastConnectedAt ?? 0) - (a.lastConnectedAt ?? 0))
      .slice(0, limit);
    for (const h of found) {
      out.push({
        key: h.id,
        section: "Hosts",
        label: h.label,
        detail: hostAddress(h),
        icon: <HostAvatar host={h} size={24} />,
        run: () => openHost(h),
      });
    }
    if (query) {
      for (const h of found.slice(0, 3).filter((h) => h.protocol !== "telnet")) {
        out.push({
          key: `files-${h.id}`,
          section: "Arquivos",
          label: `Arquivos de ${h.label}`,
          icon: icon("folder"),
          run: () => openHostFiles(h),
        });
      }
      workspaces
        .filter((w) => matches(query, w.name))
        .forEach((w) =>
          out.push({ key: w.id, section: "Workspaces", label: w.name, icon: icon("grid"), run: () => openWorkspace(w) }),
        );
      snippets
        .filter((s) => matches(query, s.name, s.command))
        .slice(0, 6)
        .forEach((s) =>
          out.push({
            key: s.id,
            section: "Snippets",
            label: s.name,
            detail: s.command.split("\n")[0],
            icon: icon("bolt"),
            run: () => (inTab ? runSnippetHere(s, true) : runSnippetOnHosts(s)),
          }),
        );
    }
    actions
      .filter((a) => matches(query, a.label))
      .forEach((a) => out.push({ key: a.label, section: "Ir para", label: a.label, icon: icon(a.icon), run: a.run }));
    return out;
  }, [query, hosts, tabs, inTab, snippets, workspaces]);
}

export function CommandPalette() {
  const open = useUi((s) => s.paletteOpen);
  return open ? <Palette /> : null;
}

function Palette() {
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const entries = useEntries(query);
  const close = () => useUi.getState().openPalette(false);
  const current = Math.min(index, entries.length - 1);

  useEffect(() => {
    list.current?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest" });
  }, [current]);

  const choose = (e: Entry | undefined) => {
    if (!e) return;
    close();
    e.run();
  };

  return (
    <div className="palette-backdrop" onMouseDown={(e) => e.target === e.currentTarget && close()}>
      <div className="palette" role="dialog" aria-modal="true" aria-label="Paleta de comandos">
        <div className="palette-input">
          <Icon name="search" size={17} />
          <input
            autoFocus
            value={query}
            placeholder="Host, comando ou usuário@servidor"
            spellCheck={false}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-list"
            onChange={(e) => {
              setQuery(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === "Escape") close();
              else if (e.key === "Enter") choose(entries[current]);
              else if (e.key === "ArrowDown") setIndex((current + 1) % entries.length);
              else if (e.key === "ArrowUp") setIndex((current - 1 + entries.length) % entries.length);
              else return;
              e.preventDefault();
              e.stopPropagation();
            }}
          />
        </div>
        <ul id="palette-list" role="listbox" ref={list}>
          {entries.map((e, i) => (
            <li key={e.key} role="presentation">
              {e.section !== entries[i - 1]?.section && <div className="palette-section">{e.section}</div>}
              <button
                role="option"
                aria-selected={i === current}
                tabIndex={-1}
                onPointerMove={() => setIndex(i)}
                onClick={() => choose(e)}
              >
                <span className="palette-icon">{e.icon}</span>
                <span className="palette-label">{e.label}</span>
                {e.detail && <span className="palette-detail">{e.detail}</span>}
              </button>
            </li>
          ))}
          {entries.length === 0 && <li className="none">Nada encontrado para “{query}”.</li>}
        </ul>
      </div>
    </div>
  );
}
