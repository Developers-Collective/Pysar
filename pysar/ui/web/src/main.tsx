// Must come first: the imports below read window.desktop
import { HostError, NotAvailableError } from "./desktop";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { TITLEBAR_HEIGHT } from "../shared/desktop";
import { App } from "./App";
import { showError } from "./shell/ArchiveErrors";
import { ViewBoundary } from "./shell/ViewBoundary";
import { SettingsWindow } from "./settings/SettingsWindow";
import { loadSettings } from "./settings/settings";
import "./styles/shell.css";

// Page errors go to Pysar's log file for bug reports
function logError(error: unknown, where = "") {
  // WebKit stacks can be as bare as "@", so the message always leads
  const message = error instanceof Error ? `${error.name}: ${error.message}${where}\n${error.stack ?? ""}` : `${String(error)}${where}`;
  void window.desktop.logPageError(message.trim().slice(0, 4000)).catch(() => {});
}
window.addEventListener("error", event => logError(event.error ?? event.message, event.filename ? ` (${event.filename}:${event.lineno})` : ""));
window.addEventListener("unhandledrejection", (event) => {
  logError(event.reason);
  // Show host errors from calls nobody awaited
  if (event.reason instanceof NotAvailableError) showError("Unavailable", event.reason);
  else if (event.reason instanceof HostError) showError("Operation failed", event.reason);
});

const root = document.documentElement;
// gui_lib's chrome.js sets its own platform names ("macos", "gtk") and the title bar styles
// use those. This is only a fallback until chrome.js sets it.
root.dataset.platform ||= window.desktop.platform;
root.style.setProperty("--titlebar-h", `${TITLEBAR_HEIGHT}px`);
loadSettings();

const container = document.getElementById("root");
if (!container) throw new Error("index.html is missing #root");


void window.desktop.getWindowRole().catch((error: unknown) => {
  logError(error);
  return "main" as const;
}).then((role) => {
  // An uncaught render error replaces the window instead of leaving it blank
  createRoot(container).render(
    <StrictMode>
      <ViewBoundary name={role === "settings" ? "settings window" : "window"} page>
        {role === "settings" ? <SettingsWindow /> : <App />}
      </ViewBoundary>
    </StrictMode>,
  );
});
