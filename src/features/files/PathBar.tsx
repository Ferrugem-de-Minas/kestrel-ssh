import { tr } from "../../lib/i18n";
import { useEffect, useRef, useState } from "react";
import { Icon } from "../../components/Icon";

/** "/home/ana" -> [["/", "/"], ["home", "/home"], ["ana", "/home/ana"]] */
function crumbs(path: string): [string, string][] {
  const root = path.startsWith("/") ? "/" : "";
  const parts = path.split("/").filter(Boolean);
  const all = parts.map((p, i): [string, string] => [p, root + parts.slice(0, i + 1).join("/")]);
  return root ? [["/", "/"], ...all] : all;
}

/** Caminho clicável; duplo clique (ou o lápis) deixa digitar. */
export function PathBar({ path, onGo }: { path: string; onGo: (path: string) => void }) {
  const [typing, setTyping] = useState(false);
  const nav = useRef<HTMLElement>(null);
  // Num caminho comprido, o que interessa é o fim.
  useEffect(() => {
    nav.current?.scrollTo({ left: nav.current.scrollWidth });
  }, [path, typing]);

  if (typing) {
    return (
      <form
        className="grow"
        onSubmit={(e) => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get("path"));
          setTyping(false);
          onGo(value.trim() || "/");
        }}
      >
        <input
          name="path"
          className="path-input"
          defaultValue={path}
          aria-label={tr("Caminho", "Path")}
          spellCheck={false}
          autoFocus
          onFocus={(e) => e.target.select()}
          onBlur={() => setTyping(false)}
          onKeyDown={(e) => e.key === "Escape" && setTyping(false)}
        />
      </form>
    );
  }
  const all = crumbs(path);
  return (
    <nav ref={nav} className="crumbs grow" aria-label={tr("Caminho", "Path")} onDoubleClick={() => setTyping(true)}>
      {all.map(([label, full], i) => (
        <span key={full}>
          {i > 1 && <Icon name="chevron" size={11} />}
          <button disabled={full === path} onClick={() => onGo(full)}>
            {label}
          </button>
        </span>
      ))}
      <button className="icon-btn" aria-label={tr("Digitar o caminho", "Type the path")} title={tr("Digitar o caminho", "Type the path")} onClick={() => setTyping(true)}>
        <Icon name="pencil" size={12} />
      </button>
    </nav>
  );
}
