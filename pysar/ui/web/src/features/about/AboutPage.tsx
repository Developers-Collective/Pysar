import { Fragment, type ReactElement, type MouseEvent as ReactMouseEvent, useEffect, useState } from "react";
import nsmlwLogo from "../../assets/nsmlw.png";
import appIcon from "../../assets/pysar-256.png";
import { host } from "../../core/hostBridge";
import { getAppVersion, openLink } from "../start/startHost";
import { versionLabel } from "../start/startModel";
import { LEARN_LINKS, versionText } from "../start/startWords";
import styles from "./AboutPage.module.css";
import { DISCLAIMER, NSMLW, NSMLW_TEXT, OPEN_DISCORD, SUMMARY, THANKS } from "./aboutWords";

const NSMLW_DISCORD = "https://discord.gg/4s72Nnm";

interface AboutPageProps {
  /** Open another page of the help window, like Documentation. */
  onHelp(page: string): void;

  /** Receive the error when a link or View source fails to open. */
  onError(error: unknown): void;
}

/** Show the About page: the version, the credits and the NSMLW community. */
export function AboutPage({ onHelp, onError }: AboutPageProps): ReactElement {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let current = true;
    getAppVersion().then(
      found => {
        if (current) {
          setVersion(found);
        }
      },
      () => {},
    );

    return () => {
      current = false;
    };
  }, []);

  const versionLine = versionText(version ? versionLabel(version) : "…");

  const visit =
    (url: string) =>
    (event: ReactMouseEvent): void => {
      event.preventDefault();
      void openLink(url).catch(onError);
    };

  const showHelp =
    (page: string) =>
    (event: ReactMouseEvent): void => {
      event.preventDefault();
      onHelp(page);
    };

  // View source runs the Help menu's command help.source. The host knows the
  // project page's address.
  const viewSource = (event: ReactMouseEvent): void => {
    event.preventDefault();
    void host("runCommand", "help.source").catch(onError);
  };

  return (
    <div className={styles.content}>
      <header className={styles.identity}>
        <img src={appIcon} className={styles.logo} alt="" />
        <h1>Pysar</h1>
        <p className={styles.version}>{versionLine}</p>
        <p className={styles.summary}>{SUMMARY}</p>
      </header>
      <section className={styles.section} aria-labelledby="about-credits">
        <h2 id="about-credits">Credits</h2>
        <dl className={styles.rows}>
          <dt>Made by</dt>
          <dd className={styles.name}>Ogu99</dd>
        </dl>
      </section>
      <section className={styles.section} aria-labelledby="about-thanks">
        <h2 id="about-thanks">Special thanks</h2>
        <dl className={styles.rows}>
          {THANKS.map(([name, why]) => (
            <Fragment key={name}>
              <dt className={styles.name}>{name}</dt>
              <dd>{why}</dd>
            </Fragment>
          ))}
        </dl>
      </section>
      <section className={styles.community} aria-labelledby="about-community">
        <a
          href={NSMLW_DISCORD}
          className={styles.badge}
          onClick={visit(NSMLW_DISCORD)}
          title={OPEN_DISCORD}
          aria-label={OPEN_DISCORD}
        >
          <img src={nsmlwLogo} className={styles.burst} alt="" />
        </a>
        <div className={styles.communityText}>
          <span className={styles.eyebrow}>Community</span>
          <h2 id="about-community">{NSMLW}</h2>
          <p>{NSMLW_TEXT}</p>
          <a href={NSMLW_DISCORD} className={styles.join} onClick={visit(NSMLW_DISCORD)}>
            Join the Discord{" "}
            <span className={styles.arrow} aria-hidden="true">
              ↗
            </span>
          </a>
        </div>
      </section>
      <nav className={styles.links} aria-label="Learn more">
        {LEARN_LINKS.map(link =>
          "help" in link ? (
            <a key={link.label} href={`#${link.help}`} onClick={showHelp(link.help)}>
              {link.label}
            </a>
          ) : (
            <a key={link.label} href={link.url} onClick={visit(link.url)}>
              {link.label}
            </a>
          ),
        )}
        <a href="#source" onClick={viewSource}>
          View source
        </a>
      </nav>
      <p className={styles.disclaimer}>{DISCLAIMER}</p>
    </div>
  );
}
