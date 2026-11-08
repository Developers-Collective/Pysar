import { Component, type ErrorInfo, type ReactNode } from "react";
import { ViewErrorIcon } from "../icons";
import { boundaryReport, errorText, isChunkLoadError, keysChanged } from "./boundaryModel";
import styles from "./ViewBoundary.module.css";

/** An error boundary that replaces a crashed view with an error panel and logs the error.

    It resets on its own when resetKeys change, like an inspector's sound. A lazy view can
    use onReset to retry its chunk (lazyView.ts). For a chunk that's gone
    after a rebuild it offers Reload window (boundaryModel.ts). With page it covers the whole
    window, title bar included. */
export class ViewBoundary extends Component<{
  /** For the log, like "sequence editor" */
  name: string;
  resetKeys?: readonly unknown[];
  onReset?(): void;
  page?: boolean;
  children: ReactNode;
}, { error: { value: unknown } | null }> {
  override state: { error: { value: unknown } | null } = { error: null };

  static getDerivedStateFromError(error: unknown) {
    return { error: { value: error } };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo) {
    try {
      void window.desktop.logPageError(boundaryReport(this.props.name, error, info.componentStack)).catch(() => {});
    } catch {
      // No host to log to. React already logged it to the console.
    }
  }

  override componentDidUpdate(previous: { resetKeys?: readonly unknown[] }) {
    if (this.state.error && keysChanged(previous.resetKeys, this.props.resetKeys)) this.reset();
  }

  reset = () => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  override render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const chunk = isChunkLoadError(error.value);
    const hint = chunk
      ? "This view couldn't load. Reload the window. Open archives will stay open."
      : "Retry this view. If it fails again, include the app log in a bug report.";
    return <div className={styles.boundary} data-page={this.props.page || undefined} role="alert">
      {/* Keeps the window draggable by its top edge */}
      {this.props.page && <div className={styles.titleBar} data-titlebar aria-hidden="true" />}
      <div className={styles.card}>
        <ViewErrorIcon className={styles.icon} />
        <h2>View error</h2>
        <p className={styles.message}>{errorText(error.value)}</p>
        <p className={styles.hint}>{hint}</p>
        <div className={styles.actions}>
          <button type="button" onClick={this.reset} data-primary={!chunk || undefined}>Retry</button>
          {(chunk || this.props.page) && <button type="button" onClick={() => window.location.reload()} data-primary={chunk || undefined}>Reload window</button>}
        </div>
      </div>
    </div>;
  }
}
