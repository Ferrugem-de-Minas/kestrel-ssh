import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/inter/wght.css";
import "@fontsource-variable/jetbrains-mono/wght.css";
import "@xterm/xterm/css/xterm.css";
import "./styles.css";
import App from "./App";
import { watchAppTheme } from "./state/settingsStore";

watchAppTheme();

// O xterm mede a largura dos caracteres ao abrir: a fonte mono precisa estar carregada antes.
const fonts = ["400 14px", "700 14px"].map((w) => document.fonts.load(`${w} "JetBrains Mono Variable"`));

Promise.allSettled(fonts).then(() =>
  createRoot(document.getElementById("root")!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
