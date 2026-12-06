import { type CSSProperties, type KeyboardEvent, type ReactElement, useId } from "react";
import type { ColorModeSetting, Settings } from "../../../shared/settings";
import { detectPlatform } from "../../core/common";
import { changeSetting, useBackdrops, useSettings } from "../../core/settings/settings";
import { COLOR_THEMES, type ColorTheme } from "../../styles/themeWords";
import { CheckIcon } from "../../ui/icons";
import styles from "./AppearanceSettings.module.css";
import form from "./SettingsForm.module.css";
import { OPACITY_COMPOSITOR, OPACITY_WINDOWS } from "./settingsWords";
import { ThemePreview } from "./ThemePreview";

const GRADIENT_STOPS = ["Start", "Middle", "End"] as const;

const CUSTOM: ColorTheme = { id: "custom", name: "Custom" };
const THEMES: readonly ColorTheme[] = [...COLOR_THEMES, CUSTOM];

const MODES: readonly { value: ColorModeSetting; label: string }[] = [
  { value: "system", label: "Follow system" },
  { value: "light", label: "Light" },
  { value: "dark", label: "Dark" },
];

/**
 * Show the Appearance settings: the light or dark mode, the opacity of the
 * content background and the color theme.
 */
export function AppearanceSettings(): ReactElement {
  const settings = useSettings();
  const backdrops = useBackdrops();
  const seeThrough = backdrops.includes("clear");
  const opacityNote = detectPlatform() === "win32" ? OPACITY_WINDOWS : OPACITY_COMPOSITOR;

  return (
    <>
      <section className={form.group} aria-label="Window">
        <Mode settings={settings} />
        <ContentOpacity settings={settings} seeThrough={seeThrough} />
        {!seeThrough && <small className={form.footnote}>{opacityNote}</small>}
      </section>
      <ColorThemes settings={settings} />
    </>
  );
}

/** Show the mode as a segmented radio group: Follow system, Light or Dark. */
function Mode({ settings }: { settings: Settings }): ReactElement {
  const id = useId();
  const checked = MODES.findIndex(mode => mode.value === settings.colorMode);
  const index = Math.max(0, checked);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const step = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 }[event.key];
    if (!step) {
      return;
    }

    event.preventDefault();
    const next = MODES[(index + step + MODES.length) % MODES.length]!;
    changeSetting("colorMode", next.value);
    event.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus();
  };

  return (
    <div className={form.row}>
      <span id={`${id}-title`} className={form.label}>
        Mode
      </span>
      <div
        className={form.segmented}
        role="radiogroup"
        aria-labelledby={`${id}-title`}
        onKeyDown={onKeyDown}
        style={{ "--count": MODES.length, "--index": index } as CSSProperties}
      >
        <span className={form.thumb} aria-hidden="true" />
        {MODES.map(mode => (
          <button
            key={mode.value}
            type="button"
            role="radio"
            data-value={mode.value}
            aria-checked={mode.value === settings.colorMode}
            tabIndex={mode.value === settings.colorMode ? 0 : -1}
            onClick={() => changeSetting("colorMode", mode.value)}
          >
            {mode.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/**
 * Show the content opacity slider. Where the system has no see-through windows,
 * it stays disabled at 100%.
 */
function ContentOpacity({ settings, seeThrough }: { settings: Settings; seeThrough: boolean }): ReactElement {
  const id = useId();
  const value = seeThrough ? settings.contentOpacity : 100;

  return (
    <div className={form.row}>
      <label htmlFor={`${id}-opacity`} className={form.label}>
        Content opacity
      </label>
      <span className={styles.slider}>
        <input
          id={`${id}-opacity`}
          type="range"
          min={0}
          max={100}
          step={1}
          value={value}
          disabled={!seeThrough}
          style={{ "--value": `${value}%` } as CSSProperties}
          onChange={event => changeSetting("contentOpacity", Number(event.target.value))}
        />
        <output htmlFor={`${id}-opacity`}>{value}%</output>
      </span>
    </div>
  );
}

/**
 * Show the color themes as one radio group of cards. Each card shows the theme
 * on a miniature Pysar window over the theme's name. While the custom theme is
 * chosen, its gradient stops show after the cards.
 */
function ColorThemes({ settings }: { settings: Settings }): ReactElement {
  const id = useId();

  return (
    <section className={form.group} aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className={form.heading}>
        Color theme
      </h2>
      <div className={styles.themes} role="radiogroup" aria-labelledby={`${id}-title`}>
        {THEMES.map(theme => (
          <ThemeCard key={theme.id} theme={theme} name={id} settings={settings} />
        ))}
      </div>
      {settings.colorTheme === CUSTOM.id && <CustomGradient gradient={settings.customGradient} />}
    </section>
  );
}

interface ThemeCardProps {
  theme: ColorTheme;

  /** The radio group's name, the same for every card. */
  name: string;
  settings: Settings;
}

/**
 * Show a theme's card around a hidden radio. The radio keeps the keyboard and
 * screen readers working, and the check shows the choice.
 */
function ThemeCard({ theme, name, settings }: ThemeCardProps): ReactElement {
  const chosen = settings.colorTheme === theme.id;
  const custom = theme.id === CUSTOM.id ? settings.customGradient : undefined;

  return (
    <label className={styles.card}>
      <input type="radio" name={name} checked={chosen} onChange={() => changeSetting("colorTheme", theme.id)} />
      <ThemePreview id={theme.id} custom={custom} />
      <span className={styles.name}>
        <span>{theme.name}</span>
        {chosen && <CheckIcon className={styles.check} aria-hidden="true" />}
      </span>
    </label>
  );
}

/**
 * Show the custom theme's three gradient stops, each with a color picker and
 * its hex code. The theme's other colors are derived from these three.
 */
function CustomGradient({ gradient }: { gradient: Settings["customGradient"] }): ReactElement {
  const setStop = (index: number, color: string): void => {
    const next = [...gradient] as Settings["customGradient"];
    next[index] = color;
    changeSetting("customGradient", next);
  };

  return (
    <div className={styles.stops} role="group" aria-label="Custom theme colors">
      {GRADIENT_STOPS.map((stop, index) => (
        <label key={stop} className={styles.stop}>
          {stop}
          <input
            type="color"
            className={styles.swatch}
            value={gradient[index]}
            onChange={event => setStop(index, event.target.value)}
          />
          <code>{gradient[index]}</code>
        </label>
      ))}
    </div>
  );
}
