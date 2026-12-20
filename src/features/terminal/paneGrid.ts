import type { CSSProperties } from "react";
import type { PaneLayout } from "../../api/types";

function columnsFor(layout: PaneLayout, count: number): number {
  if (layout === "columns") return count;
  if (layout === "rows" || layout === "focus") return 1;
  return Math.ceil(Math.sqrt(count));
}

/** Colunas e linhas iguais para `count` painéis. */
export function paneGrid(layout: PaneLayout, count: number): CSSProperties {
  const columns = columnsFor(layout, count);
  return { display: "grid", gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`, gridAutoRows: "minmax(0, 1fr)" };
}

/** Em grade, o último painel ocupa as colunas que sobrariam vazias. */
export function paneSpan(layout: PaneLayout, count: number, index: number): CSSProperties | undefined {
  const columns = columnsFor(layout, count);
  const missing = (columns - (count % columns)) % columns;
  return index === count - 1 && missing ? { gridColumn: `span ${missing + 1}` } : undefined;
}
