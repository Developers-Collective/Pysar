import "./core/desktop";

import { type ReactElement, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { TITLEBAR_HEIGHT } from "../shared/desktop";
import { App } from "./app/App";
import { watchActions } from "./core/actionTrail";
import { loadAudioExtensions } from "./core/audioFiles";
import { HostError, NotAvailableError } from "./core/hostBridge";
import { showError } from "./core/pageErrors";
import { loadSettings } from "./core/settings/settings";
import { HelpWindow } from "./features/help/HelpWindow";
import { SettingsWindow } from "./features/settings/SettingsWindow";
import { ViewBoundary } from "./ui/ViewBoundary";
import "./styles/shell.css";

function logError(error: unknown, where = ""): void {
  // WebKit stacks can be as bare as "@", so always lead with the error message.
  let message = `${String(error)}${where}`;
  if (error instanceof Error) {
    message = `${error.name}: ${error.message}${where}\n${error.stack ?? ""}`;
  }

  void window.desktop.logPageError(message.trim().slice(0, 4000)).catch(() => {});
}

/** Return the page that a window of this role shows. */
function windowPage(role: "main" | "settings" | "help"): ReactElement {
  if (role === "settings") {
    return <SettingsWindow />;
  }

  if (role === "help") {
    return <HelpWindow />;
  }

  return <App />;
}

window.addEventListener("error", event => {
  const where = event.filename ? ` (${event.filename}:${event.lineno})` : "";
  logError(event.error ?? event.message, where);
});

window.addEventListener("unhandledrejection", event => {
  logError(event.reason);

  // Surface host errors from fire-and-forget calls that nobody awaited.
  if (event.reason instanceof NotAvailableError) {
    showError("Unavailable", event.reason);
  } else if (event.reason instanceof HostError) {
    showError("Operation failed", event.reason);
  }
});

const root = document.documentElement;

// Until gui_lib's chrome.js sets its own platform names ("win32", "macos" or
// "gtk"), use the same names so title bar and status bar styles apply from the
// first frame. The page itself detects "darwin" and "linux".
const CHROME_PLATFORMS: Record<string, string> = { win32: "win32", darwin: "macos", linux: "gtk" };
root.dataset.platform ||= CHROME_PLATFORMS[window.desktop.platform] ?? window.desktop.platform;
root.style.setProperty("--titlebar-h", `${TITLEBAR_HEIGHT}px`);
loadSettings();

// Problem reports list what the user clicked and ran, in every window.
watchActions();

const container = document.getElementById("root");
if (!container) {
  throw new Error("index.html is missing #root");
}

// Archive windows need audio extensions loaded before their first render.
// Settings and Help windows do not expose that host method.
void window.desktop
  .getWindowRole()
  .catch((error: unknown) => {
    logError(error);
    return "main" as const;
  })
  .then(async role => {
    if (role === "main") {
      await loadAudioExtensions().catch(logError);
    }

    return role;
  })
  .then(role => {
    const name = role === "main" ? "window" : `${role} window`;

    createRoot(container).render(
      <StrictMode>
        <ViewBoundary name={name} page>
          {windowPage(role)}
        </ViewBoundary>
      </StrictMode>,
    );
  });
