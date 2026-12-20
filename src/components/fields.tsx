import { tr } from "../lib/i18n";
import { useState, type ReactNode } from "react";
import { Icon, type IconName } from "./Icon";

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

export function Toggle({
  label,
  hint,
  checked,
  onChange,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="toggle">
      <span>
        <span className="toggle-label">{label}</span>
        {hint && <span className="field-hint">{hint}</span>}
      </span>
      <input type="checkbox" role="switch" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}

export interface Option<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
}

export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
  iconsOnly,
}: {
  label: string;
  value: T;
  options: Option<T>[];
  onChange: (v: T) => void;
  iconsOnly?: boolean;
}) {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          aria-label={iconsOnly ? o.label : undefined}
          title={iconsOnly ? o.label : undefined}
          onClick={() => onChange(o.value)}
        >
          {o.icon && <Icon name={o.icon} size={15} />}
          {!iconsOnly && o.label}
        </button>
      ))}
    </div>
  );
}

export function Select({
  value,
  options,
  onChange,
  empty,
}: {
  value: string;
  options: { value: string; label: string }[];
  onChange: (v: string) => void;
  /** Texto da opção vazia; sem ele, a escolha é obrigatória. */
  empty?: string;
}) {
  return (
    <span className="select">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {empty !== undefined && <option value="">{empty}</option>}
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
      <Icon name="down" size={14} />
    </span>
  );
}

/** Etiquetas: Enter ou vírgula acrescenta, Backspace no vazio remove a última. */
export function TagInput({ value, onChange, known }: { value: string[]; onChange: (v: string[]) => void; known: string[] }) {
  const [text, setText] = useState("");
  const add = (raw: string) => {
    const tags = raw.split(",").map((t) => t.trim()).filter((t) => t && !value.includes(t));
    if (tags.length) onChange([...value, ...tags]);
    setText("");
  };
  return (
    <span className="tag-input">
      {value.map((t) => (
        <span key={t} className="tag">
          {t}
          <button type="button" aria-label={tr(`Tirar ${t}`, `Remove ${t}`)} onClick={() => onChange(value.filter((x) => x !== t))}>
            <Icon name="x" size={10} />
          </button>
        </span>
      ))}
      <input
        value={text}
        list="known-tags"
        placeholder={value.length ? "" : "ex.: web, cliente-x"}
        onChange={(e) => (e.target.value.includes(",") ? add(e.target.value) : setText(e.target.value))}
        onBlur={() => add(text)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && text.trim()) {
            e.preventDefault();
            add(text);
          } else if (e.key === "Backspace" && !text) {
            onChange(value.slice(0, -1));
          }
        }}
      />
      <datalist id="known-tags">
        {known.filter((t) => !value.includes(t)).map((t) => <option key={t} value={t} />)}
      </datalist>
    </span>
  );
}

/** Parte do formulário que abre e fecha. `summary` diz o que já está definido. */
export function Section({
  title,
  summary,
  open: initial = false,
  children,
}: {
  title: string;
  summary?: string | null;
  open?: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(initial);
  return (
    <section className="form-section">
      <button type="button" className="section-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        <Icon name="chevron" size={13} />
        {title}
        {summary && <span className="section-summary">{summary}</span>}
      </button>
      {open && <div className="section-body">{children}</div>}
    </section>
  );
}
