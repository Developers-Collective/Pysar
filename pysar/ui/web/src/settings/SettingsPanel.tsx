import { useState, type ComponentType, type ReactNode } from "react";
import { AppearanceIcon, MidiIcon, PrivacyIcon } from "../icons";
import { AppearanceSettings } from "./AppearanceSettings";
import { MidiSettings } from "./MidiSettings";
import { PrivacySettings } from "./PrivacySettings";
import styles from "./SettingsPanel.module.css";

interface Section {
  id: string;
  label: string;
  icon: ReactNode;
  Content: ComponentType;
}

const SECTIONS: Section[] = [
  {
    id: "appearance",
    label: "Appearance",
    icon: <AppearanceIcon />,
    Content: AppearanceSettings,
  },
  {
    id: "midi",
    label: "MIDI",
    icon: <MidiIcon />,
    Content: MidiSettings,
  },
  {
    id: "privacy",
    label: "Privacy",
    icon: <PrivacyIcon />,
    Content: PrivacySettings,
  },
];

/** Section list on the left, the selected section's settings beside it. Fills the settings window. */
export function SettingsPanel() {
  const [sectionId, setSectionId] = useState(SECTIONS[0]!.id);
  const section = SECTIONS.find((item) => item.id === sectionId) ?? SECTIONS[0]!;
  return (
    <div className={styles.frame}>
      <nav className={styles.nav} aria-label="Settings sections">
        <h2>Settings</h2>
        {SECTIONS.map((item) => (
          <button
            key={item.id}
            type="button"
            aria-current={item.id === section.id ? "page" : undefined}
            onClick={() => setSectionId(item.id)}
          >
            {item.icon}
            {item.label}
          </button>
        ))}
      </nav>
      <section className={styles.content} aria-label={section.label}>
        <header className={styles.header}>
          <h3>{section.label}</h3>
        </header>
        <div className={styles.body}>
          <section.Content />
        </div>
      </section>
    </div>
  );
}
