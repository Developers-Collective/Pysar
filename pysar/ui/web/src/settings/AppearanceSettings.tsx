import { useId, type CSSProperties } from "react";
import type { Settings } from "../../shared/settings";
import { COLOR_THEMES } from "../styles/colorThemes";
import { customThemeProperties } from "../styles/customTheme";
import { changeSetting, useBackdrops, useSettings } from "./settings";
import styles from "./AppearanceSettings.module.css";

const GRADIENT_STOPS = ["Start", "Middle", "End"] as const;

export function AppearanceSettings() {
  const settings = useSettings();
  return (
    <>
      <ColorThemes settings={settings} />
      <ContentBackground settings={settings} />
    </>
  );
}

function ColorThemes({ settings }: { settings: Settings }) {
  const id = useId();
  const themes = [...COLOR_THEMES, { id: "custom", name: "Custom", description: "Your own gradient" }];

  return (
    <section className={styles.group} aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>Color theme</h4>
      <div className={styles.themes} role="radiogroup" aria-labelledby={`${id}-title`}>
        {themes.map((theme) => (
          <label key={theme.id} className={styles.theme}>
            <input
              type="radio"
              name={id}
              checked={settings.colorTheme === theme.id}
              onChange={() => changeSetting("colorTheme", theme.id)}
            />
            <ThemePreview id={theme.id} custom={theme.id === "custom" ? settings.customGradient : undefined} />
            <span className={styles.label}>
              <strong>{theme.name}</strong>
            </span>
          </label>
        ))}
      </div>
      {settings.colorTheme === "custom" && <CustomGradient gradient={settings.customGradient} />}
    </section>
  );
}

// The rest of the custom theme is derived from these three colors
function CustomGradient({ gradient }: { gradient: Settings["customGradient"] }) {
  return (
    <div className={styles.custom}>
      <span className={styles.gradient} style={{ background: `linear-gradient(90deg, ${gradient.join(", ")})` }} />
      <div className={styles.stops}>
        {GRADIENT_STOPS.map((stop, index) => (
          <label key={stop} className={styles.stop}>
            <input
              type="color"
              value={gradient[index]}
              onChange={(event) => {
                const next = [...gradient] as Settings["customGradient"];
                next[index] = event.target.value;
                changeSetting("customGradient", next);
              }}
            />
            <span>
              {stop}
              <code>{gradient[index]}</code>
            </span>
          </label>
        ))}
      </div>
    </div>
  );
}

function ContentBackground({ settings }: { settings: Settings }) {
  const id = useId();
  const backdrops = useBackdrops();
  const seeThrough = backdrops.includes("clear");

  return (
    <section className={styles.group} aria-labelledby={`${id}-title`}>
      <h4 id={`${id}-title`}>Content background</h4>
      <div className={styles.slider}>
        <label htmlFor={`${id}-opacity`}>Opacity</label>
        <input
          id={`${id}-opacity`}
          type="range"
          min={0}
          max={100}
          step={1}
          value={seeThrough ? settings.contentOpacity : 100}
          disabled={!seeThrough}
          style={{ "--value": `${seeThrough ? settings.contentOpacity : 100}%` } as CSSProperties}
          onChange={(event) => changeSetting("contentOpacity", Number(event.target.value))}
        />
        <output htmlFor={`${id}-opacity`}>{seeThrough ? settings.contentOpacity : 100}%</output>
      </div>
      {!seeThrough && (
        <small className={styles.note}>
          {window.desktop.platform === "win32"
            ? "Opacity isn't supported on Windows."
            : "Opacity requires a desktop compositor."}
        </small>
      )}
    </section>
  );
}

// A miniature window in a theme's colors. data-color-theme scopes the theme's properties to it.
// The custom theme passes its properties inline.
function ThemePreview({ id, custom }: { id: string; custom?: Settings["customGradient"] }) {
  const properties = custom ? customThemeProperties(custom) as CSSProperties : undefined;
  return (
    <span className={styles.preview} data-color-theme={id} style={properties} aria-hidden="true">
      <span className={styles.previewTitlebar}><span /></span>
      <span className={styles.previewToolbar}><span /></span>
      <span className={styles.previewPage}>
        <span className={styles.previewRow}><i data-kind="seq" /></span>
        <span className={styles.previewRow} data-selected><i data-kind="strm" /></span>
        <span className={styles.previewRow}><i data-kind="wave" /></span>
      </span>
    </span>
  );
}
