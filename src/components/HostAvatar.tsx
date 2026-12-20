import type { CSSProperties } from "react";
import type { Host } from "../api/types";
import { hostColor, hostInitials } from "../lib/hostColor";
import { Icon, type IconName } from "./Icon";

/** Quadradinho com as iniciais do host na cor dele; `live` acende o ponto verde. */
export function HostAvatar({ host, live = false, size = 36 }: { host: Host; live?: boolean; size?: number }) {
  const style = { "--host": hostColor(host), width: size, height: size, fontSize: size * 0.36 } as CSSProperties;
  return (
    <span className="avatar" style={style} aria-hidden="true">
      {hostInitials(host.label)}
      {live && <span className="live-dot" />}
    </span>
  );
}

/** A mesma moldura, com ícone: grupos, chaves, túneis… */
export function IconAvatar({ icon, tone, size = 36 }: { icon: IconName; tone?: "accent" | "ok" | "danger"; size?: number }) {
  return (
    <span className={`avatar icon ${tone ?? ""}`} style={{ width: size, height: size }} aria-hidden="true">
      <Icon name={icon} size={size * 0.5} />
    </span>
  );
}
