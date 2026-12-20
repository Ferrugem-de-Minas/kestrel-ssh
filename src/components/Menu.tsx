import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { create } from "zustand";
import { Icon, type IconName } from "./Icon";

export type MenuItem =
  | { label: string; icon?: IconName; hint?: string; danger?: boolean; disabled?: boolean; onSelect: () => void }
  | "separator";

interface MenuState {
  open: { x: number; y: number; items: MenuItem[] } | null;
}

const useMenu = create<MenuState>(() => ({ open: null }));

/** Menu de contexto, na posição do mouse. */
export function openMenu(e: MouseEvent, items: MenuItem[]) {
  e.preventDefault();
  e.stopPropagation();
  useMenu.setState({ open: { x: e.clientX, y: e.clientY, items } });
}

/** Menu preso embaixo do botão clicado. */
export function openMenuBelow(e: MouseEvent, items: MenuItem[]) {
  const r = e.currentTarget.getBoundingClientRect();
  e.stopPropagation();
  useMenu.setState({ open: { x: r.left, y: r.bottom + 4, items } });
}

export function MenuHost() {
  const menu = useMenu((s) => s.open);
  if (!menu) return null;
  return <MenuView key={`${menu.x}-${menu.y}`} {...menu} />;
}

function MenuView({ x, y, items }: { x: number; y: number; items: MenuItem[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: x, top: y });
  const close = () => useMenu.setState({ open: null });

  // Não deixa o menu sair da janela.
  useLayoutEffect(() => {
    const r = ref.current!.getBoundingClientRect();
    setPos({
      left: Math.max(8, Math.min(x, window.innerWidth - r.width - 8)),
      top: Math.max(8, Math.min(y, window.innerHeight - r.height - 8)),
    });
    ref.current!.querySelector<HTMLElement>("button:not(:disabled)")?.focus();
  }, [x, y]);

  useEffect(() => {
    window.addEventListener("blur", close);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("blur", close);
      window.removeEventListener("resize", close);
    };
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      close();
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const buttons = [...ref.current!.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    const i = buttons.indexOf(document.activeElement as HTMLElement);
    buttons[(i + (e.key === "ArrowDown" ? 1 : -1) + buttons.length) % buttons.length]?.focus();
  };

  return (
    <div
      className="menu-backdrop"
      onMouseDown={(e) => e.target === e.currentTarget && close()}
      onContextMenu={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div ref={ref} className="menu" role="menu" style={pos} onKeyDown={onKeyDown}>
        {items.map((item, i) =>
          item === "separator" ? (
            <hr key={i} />
          ) : (
            <button
              key={i}
              role="menuitem"
              className={item.danger ? "danger" : ""}
              disabled={item.disabled}
              onClick={() => {
                close();
                item.onSelect();
              }}
            >
              {item.icon ? <Icon name={item.icon} size={15} /> : <span className="menu-gap" />}
              <span className="menu-label">{item.label}</span>
              {item.hint && <kbd>{item.hint}</kbd>}
            </button>
          ),
        )}
      </div>
    </div>
  );
}

/** Botão "…" que abre um menu. */
export function MoreButton({ label, items }: { label: string; items: () => MenuItem[] }) {
  return (
    <button type="button" className="icon-btn" aria-label={label} title={label} onClick={(e) => openMenuBelow(e, items())}>
      <Icon name="more" size={16} />
    </button>
  );
}

/** Cabeçalho das páginas do cofre. */
export function PageHeader({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {hint && <p>{hint}</p>}
      </div>
      <div className="page-actions">{children}</div>
    </header>
  );
}

export function Empty({ icon, title, children }: { icon: IconName; title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <Icon name={icon} size={28} />
      <h2>{title}</h2>
      {children}
    </div>
  );
}

export function SearchInput({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="search">
      <Icon name="search" size={15} />
      <input
        value={value}
        placeholder={placeholder}
        aria-label={placeholder}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => e.key === "Escape" && onChange("")}
      />
    </div>
  );
}
