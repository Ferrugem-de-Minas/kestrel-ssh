import type { CSSProperties } from "react";
import type { Host } from "../api/types";
import { hostColor, hostInitials } from "../lib/hostColor";

/** Quadradinho com as iniciais do host na cor dele; `live` acende o ponto verde. */
export function HostAvatar({ host, live = false, size = 32 }: { host: Host; live?: boolean; size?: number }) {
  const style = { "--host": hostColor(host), width: size, height: size, fontSize: size * 0.36 } as CSSProperties;
  return (
    <span className="host-avatar" style={style} aria-hidden="true">
      {hostInitials(host.label)}
      {live && <span className="live-dot" />}
    </span>
  );
}
