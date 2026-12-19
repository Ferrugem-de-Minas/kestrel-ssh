import { useEffect, useState } from "react";
import { Icon } from "../../components/Icon";
import { closeTab } from "../../services/connectFlow";
import { useTabs, type TabStatus } from "../../state/tabsStore";
import { useUi } from "../../state/uiStore";

const statusLabel: Record<TabStatus, string> = {
  connecting: "Conectando",
  connected: "Conectado",
  closed: "Desconectado",
  error: "Erro",
};

export function TabBar() {
  const { tabs, activeId, activate, move } = useTabs();
  const panel = useUi((s) => s.panel);
  const toggle = useUi((s) => s.togglePanel);
  // Reordenar arrastando com o mouse (mais confiável que drag-and-drop HTML5 nos WebViews).
  const [dragging, setDragging] = useState<number | null>(null);
  const active = tabs.find((t) => t.id === activeId);

  useEffect(() => {
    if (dragging === null) return;
    const stop = () => setDragging(null);
    window.addEventListener("pointerup", stop);
    return () => window.removeEventListener("pointerup", stop);
  }, [dragging]);

  return (
    <div className="tabbar">
      <div className="tabs" role="tablist">
        {tabs.map((t, i) => (
          <div
            key={t.id}
            role="tab"
            tabIndex={0}
            aria-selected={t.id === activeId}
            className={`tab ${t.id === activeId ? "active" : ""} ${dragging === i ? "dragging" : ""}`}
            onClick={() => activate(t.id)}
            onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && activate(t.id)}
            onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
            onPointerDown={(e) => e.button === 0 && setDragging(i)}
            onPointerEnter={() => {
              if (dragging !== null && dragging !== i) {
                move(dragging, i);
                setDragging(i);
              }
            }}
            title={`${t.title} · ${statusLabel[t.status]}`}
          >
            <span className={`dot ${t.status}`} aria-label={statusLabel[t.status]} />
            <span className="tab-title">{t.title}</span>
            <button
              className="tab-close"
              aria-label={`Fechar ${t.title}`}
              onClick={(e) => {
                e.stopPropagation();
                closeTab(t.id);
              }}
            >
              <Icon name="x" size={12} />
            </button>
          </div>
        ))}
      </div>
      <div className="tabbar-tools">
        <button
          className={`ghost ${panel === "sftp" ? "active" : ""}`}
          onClick={() => toggle("sftp")}
          disabled={!active || active.status !== "connected"}
          title="Arquivos (SFTP) da aba ativa"
        >
          <Icon name="folder" size={14} /> SFTP
        </button>
      </div>
    </div>
  );
}
