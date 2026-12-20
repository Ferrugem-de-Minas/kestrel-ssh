import { tr } from "../../lib/i18n";
import { Icon, type IconName } from "../../components/Icon";
import { useUi, type VaultPage } from "../../state/uiStore";
import { useTunnels } from "../../state/vaultStores";

const main: { page: VaultPage; label: string; icon: IconName }[] = [
  { page: "hosts", label: "Hosts", icon: "server" },
  { page: "keychain", label: tr("Chaveiro", "Keychain"), icon: "key" },
  { page: "tunnels", label: tr("Túneis", "Tunnels"), icon: "tunnel" },
  { page: "snippets", label: "Snippets", icon: "bolt" },
  { page: "workspaces", label: "Workspaces", icon: "grid" },
  { page: "knownHosts", label: tr("Conhecidos", "Known"), icon: "shield" },
  { page: "logs", label: tr("Histórico", "History"), icon: "clock" },
];

export function VaultNav() {
  const tunnelsUp = useTunnels((s) => Object.values(s.statuses).filter((t) => t.running).length);
  return (
    <nav className="vault-nav" aria-label={tr("Cofre", "Vault")}>
      {main.map((item) => (
        <NavButton key={item.page} {...item} badge={item.page === "tunnels" ? tunnelsUp : 0} />
      ))}
      <span className="spacer" />
      <NavButton page="settings" label={tr("Ajustes", "Settings")} icon="settings" />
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
        <span className="count ok" title={tr("Túneis ativos", "Active tunnels")}>
          {badge}
        </span>
      )}
    </button>
  );
}
