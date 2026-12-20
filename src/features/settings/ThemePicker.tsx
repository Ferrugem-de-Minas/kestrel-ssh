import { tr } from "../../lib/i18n";
import { terminalThemes, type TerminalTheme } from "../../lib/terminalThemes";
import { useSettings } from "../../state/settingsStore";

export function ThemePicker() {
  const { terminalTheme, set } = useSettings();
  return (
    <div className="themes" role="radiogroup" aria-label={tr("Tema do terminal", "Terminal theme")}>
      {terminalThemes.map((t) => (
        <button key={t.id} type="button" role="radio" aria-checked={t.id === terminalTheme} className="theme" onClick={() => set({ terminalTheme: t.id })}>
          <ThemePreview theme={t} />
          <span>{t.name}</span>
        </button>
      ))}
    </div>
  );
}

function ThemePreview({ theme: { colors: c } }: { theme: TerminalTheme }) {
  return (
    <span className="theme-preview" style={{ background: c.background, color: c.foreground }} aria-hidden="true">
      <span>
        <span style={{ color: c.green }}>ana@web</span>:<span style={{ color: c.blue }}>~</span>$ ls
      </span>
      <span>
        <span style={{ color: c.blue }}>app</span> <span style={{ color: c.yellow }}>log</span> <span style={{ color: c.red }}>tmp</span>
        <span className="theme-cursor" style={{ background: c.cursor }} />
      </span>
    </span>
  );
}
