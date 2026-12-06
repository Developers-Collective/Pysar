import { type ComponentType, type ReactElement, type ReactNode, useState } from "react";
import { AppearanceIcon, MidiIcon, PrivacyIcon } from "../../ui/icons";
import { PanelWindow } from "../../ui/window/PanelWindow";
import frame from "../../ui/window/PanelWindow.module.css";
import { AppearanceSettings } from "./AppearanceSettings";
import { MidiSettings } from "./MidiSettings";
import { PrivacySettings } from "./PrivacySettings";
import styles from "./SettingsWindow.module.css";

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
    label: "Updates & privacy",
    icon: <PrivacyIcon />,
    Content: PrivacySettings,
  },
];

/**
 * Show the settings window's page: the sections in the sidebar and the chosen
 * section's settings in the island. Archive windows show each change at once.
 */
export function SettingsWindow(): ReactElement {
  const [sectionId, setSectionId] = useState(SECTIONS[0]!.id);
  const section = SECTIONS.find(item => item.id === sectionId) ?? SECTIONS[0]!;

  const nav = (
    <div className={frame.list}>
      {SECTIONS.map(item => (
        <button
          key={item.id}
          type="button"
          className={frame.item}
          aria-current={item.id === section.id ? "page" : undefined}
          onClick={() => setSectionId(item.id)}
        >
          {item.icon}
          <span>{item.label}</span>
        </button>
      ))}
    </div>
  );

  return (
    <PanelWindow
      navLabel="Settings sections"
      nav={nav}
      label={section.label}
      bar={<h1 className={styles.title}>{section.label}</h1>}
    >
      <div className={styles.page}>
        <section.Content />
      </div>
    </PanelWindow>
  );
}
