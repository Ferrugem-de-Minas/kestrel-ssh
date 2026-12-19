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

export function Modal({ title, onClose, children, footer, tone = "default", width = 440, icon }: Props) {
  const cardRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    // Foca o primeiro campo (ou botão) ao abrir.
    const first = cardRef.current?.querySelector<HTMLElement>("input, select, textarea, button.primary");
    first?.focus();
    return () => window.removeEventListener("keydown", onKey, true);
  }, [onClose]);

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
          <button className="icon-btn" onClick={onClose} aria-label="Fechar">
            <Icon name="x" size={15} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-footer">{footer}</footer>}
      </div>
    </div>
  );
}
