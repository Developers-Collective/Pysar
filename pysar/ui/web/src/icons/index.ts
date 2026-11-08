// The UI's icons as React components.
//
// Icons take <svg> props. A className, width or strokeWidth changes one where it's used, and CSS
// around an icon overrides its drawing style too. Each icon is drawn once on its grid: 16px for
// most, 12px for small marks, 20px and 24px for toolbars and notices. Window controls drawn like
// the system's and animated drawings stay with their components.

export * from "./common";
export * from "./editor";
export * from "./Icon";
export * from "./pasting";
export * from "./platforms";
export * from "./playback";
export * from "./sounds";
export * from "./views";
export * from "./window";
