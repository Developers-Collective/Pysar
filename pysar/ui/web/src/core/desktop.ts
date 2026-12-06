// Window chrome, app menu and shared settings implementation for
// window.desktop. Feature and archive RPCs live in *Host.ts modules.

import type { Desktop, MenuItem, WindowChrome, WindowState } from "../../shared/desktop";
import type { Settings } from "../../shared/settings";
import { detectPlatform } from "./common";
import { call, host, hostOr, on } from "./hostBridge";
import { showAppMenu } from "./menuState";

interface ShellWindowState {
  maximized: boolean;
  minimized: boolean;
  fullscreen: boolean;
  focused: boolean;
}

/** Window measurements that gui_lib injects once the page has loaded. */
interface ChromeInfo {
  windowControls?: { gap?: number };
}

declare global {
  interface Window {
    desktop: Desktop;
    __pysarChromeInfo?: ChromeInfo;
  }
}

// The gap between the macOS traffic lights, for FullscreenWindowControls.
// It differs between macOS versions, so gui_lib measures it from AppKit and
// passes it in the chrome info.
function trafficLightGap(): number {
  return window.__pysarChromeInfo?.windowControls?.gap ?? 6;
}

function windowState(state: ShellWindowState): WindowState {
  return { fullscreen: state.fullscreen, focused: state.focused, trafficLightGap: trafficLightGap() };
}

async function leaveFullScreen(): Promise<void> {
  const state = await call<ShellWindowState>("window.state");
  if (state.fullscreen) {
    await call<void>("window.toggleFullscreen");
  }
}

const desktop: Desktop = {
  platform: detectPlatform(),

  showMenu: position => showAppMenu(position),
  getMenu: () => call<MenuItem[]>("window.menu").catch(() => []),
  runMenuItem: id => call("window.menuAction", { id }),
  onMenuChange: listener => on("window.menu", listener),
  getWindowState: () => call<ShellWindowState>("window.state").then(windowState),
  getWindowChrome: () => call<WindowChrome>("window.chrome"),
  setBackdrop: backdrop => call("window.setBackdrop", { backdrop }),
  onWindowStateChange: listener => on<ShellWindowState>("window.state", state => listener(windowState(state))),
  closeWindow: () => call("window.close"),
  leaveFullScreen,

  getSettings: () => hostOr<Settings | null>("getSettings", null),
  setSetting: (key, value) => hostOr("setSetting", undefined, key, value),
  shareSetting: (key, value) => hostOr("shareSetting", undefined, key, value),
  onSettingChanged: listener => on("desktop.settingChanged", listener),
  openSettings: () => host("openSettings"),
  openHelp: page => host("openHelp", page ?? null),
  getWindowRole: () => hostOr<"main" | "settings" | "help">("getWindowRole", "main"),
  logPageError: message => hostOr("logPageError", undefined, message),
};

window.desktop = desktop;
