import { Icon, type IconName } from "../../components/Icon";
import { useUi, type VaultPage } from "../../state/uiStore";
import { useTunnels } from "../../state/vaultStores";

const main: { page: VaultPage; label: string; icon: IconName }[] = [
  { page: "hosts", label: "Hosts", icon: "server" },
  { page: "keychain", label: "Chaveiro", icon: "key" },
  { page: "tunnels", label: "Túneis", icon: "tunnel" },
  { page: "snippets", label: "Snippets", icon: "bolt" },
  { page: "workspaces", label: "Workspaces", icon: "grid" },
  { page: "knownHosts", label: "Conhecidos", icon: "shield" },
  { page: "logs", label: "Histórico", icon: "clock" },
];

export function VaultNav() {
  const tunnelsUp = useTunnels((s) => Object.values(s.statuses).filter((t) => t.running).length);
  return (
    <nav className="vault-nav" aria-label="Cofre">
      {main.map((item) => (
        <NavButton key={item.page} {...item} badge={item.page === "tunnels" ? tunnelsUp : 0} />
      ))}
      <span className="spacer" />
      <NavButton page="settings" label="Ajustes" icon="settings" />
    </nav>
  );
}

function NavButton({ page, label, icon, badge = 0 }: { page: VaultPage; label: string; icon: IconName; badge?: number }) {
  const on = useUi((s) => s.view.kind === "vault" && s.view.page === page);
  const go = useUi((s) => s.go);
  return (
    <button className={on ? "on" : ""} title={label} aria-current={on ? "page" : undefined} onClick={() => go(page)}>
      <Icon name={icon} size={17} />
      <span className="nav-label">{label}</span>
      {badge > 0 && (
        <span className="count ok" title="Túneis ativos">
          {badge}
        </span>
      )}
    </button>
  );
}
