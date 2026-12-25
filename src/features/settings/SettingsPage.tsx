import { locale, tr } from "../../lib/i18n";
import { getVersion } from "@tauri-apps/api/app";
import { useEffect, useState, type ReactNode } from "react";
import { Field, Segmented, Select, Toggle } from "../../components/fields";
import { PageHeader } from "../../components/Menu";
import { plural } from "../../lib/format";
import { isMac, shortcutList } from "../../lib/shortcuts";
import { useHistory } from "../../state/historyStore";
import { defaults, useSettings } from "../../state/settingsStore";
import { BackupSettings } from "./BackupSettings";
import { TeamSettings } from "./TeamSettings";
import { ThemePicker } from "./ThemePicker";

const fonts = ["JetBrains Mono Variable", "Fira Code", "Cascadia Code", "Source Code Pro", "Hack", "Ubuntu Mono", "DejaVu Sans Mono", "Menlo", "Consolas"];

export function SettingsPage() {
  return (
    <div className="settings">
      <PageHeader title={tr("Ajustes", "Settings")} />
      <Block title={tr("Aparência", "Appearance")}>
        <AppTheme />
      </Block>
      <Block title="Terminal">
        <TerminalSettings />
      </Block>
      <Block title={tr("Comportamento", "Behavior")}>
        <Behavior />
      </Block>
      <Block title={tr("Backup e outros computadores", "Backup and other computers")}>
        <BackupSettings />
      </Block>
      <Block title={tr("Cofres de equipe", "Team vaults")}>
        <TeamSettings />
      </Block>
      <Block title={tr("Atalhos", "Shortcuts")}>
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
      label={tr("Tema do app", "App theme")}
      value={appTheme}
      onChange={(v) => set({ appTheme: v })}
      options={[
        { value: "system", label: tr("Como o sistema", "Same as the system") },
        { value: "light", label: tr("Claro", "Light") },
        { value: "dark", label: tr("Escuro", "Dark") },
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
        <Field label={tr("Fonte", "Font")} hint={tr("Se não estiver instalada, vale a JetBrains Mono.", "If it isn't installed, JetBrains Mono is used.")}>
          <Select value={s.fontFamily} onChange={(v) => s.set({ fontFamily: v })} options={fonts.map((f) => ({ value: f, label: f.replace(" Variable", "") }))} />
        </Field>
        <NumberField label={tr("Tamanho", "Size")} value={s.fontSize} min={8} max={32} step={0.5} fallback={defaults.fontSize} onChange={(fontSize) => s.set({ fontSize })} />
        <NumberField label={tr("Altura da linha", "Line height")} value={s.lineHeight} min={1} max={2} step={0.05} fallback={defaults.lineHeight} onChange={(lineHeight) => s.set({ lineHeight })} />
        <Field label={tr("Linhas guardadas", "Lines kept")}>
          <Select
            value={String(s.scrollback)}
            onChange={(v) => s.set({ scrollback: Number(v) })}
            options={[1000, 5000, 10000, 50000, 100000].map((n) => ({ value: String(n), label: n.toLocaleString(locale) }))}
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
            { value: "bar", label: tr("Barra", "Bar") },
            { value: "block", label: tr("Bloco", "Block") },
            { value: "underline", label: tr("Sublinhado", "Underline") },
          ]}
        />
      </div>
      <Toggle label={tr("Cursor piscando", "Blinking cursor")} checked={s.cursorBlink} onChange={(v) => s.set({ cursorBlink: v })} />
    </>
  );
}

function Behavior() {
  const s = useSettings();
  const { items, clear } = useHistory();
  return (
    <>
      <Toggle
        label={tr("Sugerir comandos", "Suggest commands")}
        hint={tr("Usa o que você já digitou, o histórico do shell do servidor, seus snippets e comandos comuns. Nada sai do seu computador.", "Uses what you have typed, the server's shell history, your snippets and common commands. Nothing leaves your computer.")}
        checked={s.autocomplete}
        onChange={(v) => s.set({ autocomplete: v })}
      />
      {items.length > 0 && (
        <button className="small self-start" onClick={clear}>
          {tr("Apagar ", "Delete ")}{plural(items.length, tr("comando lembrado", "remembered command"), tr("comandos lembrados", "remembered commands"))}
        </button>
      )}
      <Toggle label={tr("Copiar ao selecionar", "Copy on select")} checked={s.copyOnSelect} onChange={(v) => s.set({ copyOnSelect: v })} />
      <Toggle label={tr("Botão direito cola", "Right-click pastes")} hint={tr("Em vez de abrir o menu.", "Instead of opening the menu.")} checked={s.rightClickPastes} onChange={(v) => s.set({ rightClickPastes: v })} />
      <Toggle label={tr("Confirmar antes de fechar abas conectadas", "Confirm before closing connected tabs")} checked={s.confirmClose} onChange={(v) => s.set({ confirmClose: v })} />
      <Toggle
        label={tr("Gravar a saída dos terminais", "Record terminal output")}
        hint={tr("Fica em disco, sem cifra, legível só pelo seu usuário. Segredos que aparecerem na tela também são gravados.", "Stored on disk, unencrypted, readable only by your user. Secrets that appear on screen are recorded too.")}
        checked={s.recordSessions}
        onChange={(v) => s.set({ recordSessions: v })}
      />
    </>
  );
}

function Shortcuts() {
  const list = [
    ...shortcutList,
    { id: "tab", label: tr("Ir para a aba 1 a 9", "Go to tab 1 to 9"), keys: "Alt 1…9" },
    { id: "copy", label: tr("Copiar no terminal", "Copy in the terminal"), keys: "Ctrl Shift C" },
    { id: "paste", label: tr("Colar no terminal", "Paste in the terminal"), keys: "Ctrl Shift V" },
    { id: "link", label: tr("Abrir um link do terminal", "Open a link from the terminal"), keys: tr("Ctrl clique", "Ctrl click") },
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
      {isMac && <p className="hint">{tr("No macOS, Cmd também funciona no lugar de Ctrl.", "On macOS, Cmd also works instead of Ctrl.")}</p>}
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
