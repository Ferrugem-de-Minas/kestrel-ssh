import { tr } from "../lib/i18n";
import { useEffect, useRef, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

interface Props {
  title: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
  tone?: "default" | "danger";
  width?: number;
  icon?: IconName;
}

/** Tab dá a volta dentro do diálogo em vez de escapar para a tela de trás. */
function keepFocusInside(e: KeyboardEvent, card: HTMLElement) {
  const items = [...card.querySelectorAll<HTMLElement>("button, input, select, textarea")].filter(
    (el) => !(el as HTMLButtonElement).disabled,
  );
  const edge = e.shiftKey ? items[0] : items[items.length - 1];
  if (document.activeElement !== edge && card.contains(document.activeElement)) return;
  e.preventDefault();
  (e.shiftKey ? items[items.length - 1] : items[0])?.focus();
}

export function Modal({ title, onClose, children, footer, tone = "default", width = 440, icon }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      // Com um diálogo sobre o outro, Esc fecha só o de cima.
      const top = [...document.querySelectorAll(".modal")].pop();
      if (top !== cardRef.current) return;
      if (e.key === "Escape") {
        e.stopImmediatePropagation();
        close.current();
      }
      if (e.key === "Tab") keepFocusInside(e, cardRef.current!);
    };
    window.addEventListener("keydown", onKey, true);
    // Foca o primeiro campo (ou botão) ao abrir.
    const first = cardRef.current?.querySelector<HTMLElement>("input, select, textarea, button.primary");
    first?.focus();
    return () => {
      window.removeEventListener("keydown", onKey, true);
      previous?.focus();
    };
  }, []);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={cardRef}
        className={`modal ${tone === "danger" ? "modal-danger" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        style={{ width }}
      >
        <header className="modal-header">
          {icon && (
            <span className="modal-icon">
              <Icon name={icon} size={18} />
            </span>
          )}
          <h2>{title}</h2>
          <button className="icon-btn" onClick={onClose} aria-label={tr("Fechar", "Close")}>
            <Icon name="x" size={15} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>
  );
}
