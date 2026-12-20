import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState, type ReactNode } from "react";
import { Field, Segmented, Select, Toggle } from "../../components/fields";
import { PageHeader } from "../../components/Menu";
import { plural } from "../../lib/format";
import { isMac, shortcutList } from "../../lib/shortcuts";
import { useHistory } from "../../state/historyStore";
import { defaults, useSettings } from "../../state/settingsStore";
import { BackupSettings } from "./BackupSettings";
import { ThemePicker } from "./ThemePicker";

const fonts = ["JetBrains Mono Variable", "Fira Code", "Cascadia Code", "Source Code Pro", "Hack", "Ubuntu Mono", "DejaVu Sans Mono", "Menlo", "Consolas"];

export function SettingsPage() {
  return (
    <div className="settings">
      <PageHeader title="Ajustes" />
      <Block title="Aparência">
        <AppTheme />
      </Block>
      <Block title="Terminal">
        <TerminalSettings />
      </Block>
      <Block title="Comportamento">
        <Behavior />
      </Block>
      <Block title="Backup e outros computadores">
        <BackupSettings />
      </Block>
      <Block title="Atalhos">
        <Shortcuts />
      </Block>
      <About />
    </div>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="settings-block">
      <h2>{title}</h2>
      <div className="stack">{children}</div>
    </section>
  );
}

function AppTheme() {
  const { appTheme, set } = useSettings();
  return (
    <Segmented
      label="Tema do app"
      value={appTheme}
      onChange={(v) => set({ appTheme: v })}
      options={[
        { value: "system", label: "Como o sistema" },
        { value: "light", label: "Claro" },
        { value: "dark", label: "Escuro" },
      ]}
    />
  );
}

/** Só aplica o número quando o campo perde o foco: digitar "14" passa por "1". */
function NumberField(p: { label: string; value: number; min: number; max: number; step: number; fallback: number; onChange: (n: number) => void }) {
  const commit = (text: string) => p.onChange(Math.min(p.max, Math.max(p.min, Number(text) || p.fallback)));
  return (
    <Field label={p.label}>
      <input
        key={p.value}
        type="number"
        min={p.min}
        max={p.max}
        step={p.step}
        defaultValue={p.value}
        onBlur={(e) => commit(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && commit(e.currentTarget.value)}
      />
    </Field>
  );
}

function TerminalSettings() {
  const s = useSettings();
  return (
    <>
      <ThemePicker />
      <div className="field-row">
        <Field label="Fonte" hint="Se não estiver instalada, vale a JetBrains Mono.">
          <Select value={s.fontFamily} onChange={(v) => s.set({ fontFamily: v })} options={fonts.map((f) => ({ value: f, label: f.replace(" Variable", "") }))} />
        </Field>
        <NumberField label="Tamanho" value={s.fontSize} min={8} max={32} step={0.5} fallback={defaults.fontSize} onChange={(fontSize) => s.set({ fontSize })} />
        <NumberField label="Altura da linha" value={s.lineHeight} min={1} max={2} step={0.05} fallback={defaults.lineHeight} onChange={(lineHeight) => s.set({ lineHeight })} />
        <Field label="Linhas guardadas">
          <Select
            value={String(s.scrollback)}
            onChange={(v) => s.set({ scrollback: Number(v) })}
            options={[1000, 5000, 10000, 50000, 100000].map((n) => ({ value: String(n), label: n.toLocaleString("pt-BR") }))}
          />
        </Field>
      </div>
      <div className="field">
        <span className="field-label">Cursor</span>
        <Segmented
          label="Cursor"
          value={s.cursorStyle}
          onChange={(v) => s.set({ cursorStyle: v })}
          options={[
            { value: "bar", label: "Barra" },
            { value: "block", label: "Bloco" },
            { value: "underline", label: "Sublinhado" },
          ]}
        />
      </div>
      <Toggle label="Cursor piscando" checked={s.cursorBlink} onChange={(v) => s.set({ cursorBlink: v })} />
    </>
  );
}

function Behavior() {
  const s = useSettings();
  const { items, clear } = useHistory();
  return (
    <>
      <Toggle
        label="Sugerir comandos"
        hint="Usa o que você já digitou, o histórico do shell do servidor, seus snippets e comandos comuns. Nada sai do seu computador."
        checked={s.autocomplete}
        onChange={(v) => s.set({ autocomplete: v })}
      />
      {items.length > 0 && (
        <button className="small self-start" onClick={clear}>
          Apagar {plural(items.length, "comando lembrado", "comandos lembrados")}
        </button>
      )}
      <Toggle label="Copiar ao selecionar" checked={s.copyOnSelect} onChange={(v) => s.set({ copyOnSelect: v })} />
      <Toggle label="Botão direito cola" hint="Em vez de abrir o menu." checked={s.rightClickPastes} onChange={(v) => s.set({ rightClickPastes: v })} />
      <Toggle label="Confirmar antes de fechar abas conectadas" checked={s.confirmClose} onChange={(v) => s.set({ confirmClose: v })} />
      <Toggle
        label="Gravar a saída dos terminais"
        hint="Fica em disco, sem cifra, legível só pelo seu usuário. Segredos que aparecerem na tela também são gravados."
        checked={s.recordSessions}
        onChange={(v) => s.set({ recordSessions: v })}
      />
    </>
  );
}

function Shortcuts() {
  const list = [
    ...shortcutList,
    { id: "tab", label: "Ir para a aba 1 a 9", keys: "Alt 1…9" },
    { id: "copy", label: "Copiar no terminal", keys: "Ctrl Shift C" },
    { id: "paste", label: "Colar no terminal", keys: "Ctrl Shift V" },
    { id: "link", label: "Abrir um link do terminal", keys: "Ctrl clique" },
  ];
  return (
    <>
      <dl className="shortcuts">
        {list.map((s) => (
          <div key={s.id}>
            <dt>{s.label}</dt>
            <dd>
              <kbd>{s.keys}</kbd>
            </dd>
          </div>
        ))}
      </dl>
      {isMac && <p className="hint">No macOS, Cmd também funciona no lugar de Ctrl.</p>}
    </>
  );
}

function About() {
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion().then(setVersion, () => {});
  }, []);
  return <p className="about">Kestrel {version} · Ferrugem de Minas</p>;
}
