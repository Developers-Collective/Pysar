import { Component, type ErrorInfo, type ReactElement, type ReactNode } from "react";
import { canReport, reportProblem } from "../core/problemReports";
import { boundaryReport, errorText, isChunkLoadError, keysChanged } from "./boundaryModel";
import { ViewErrorIcon } from "./icons";
import { viewFailedHint } from "./shellWords";
import styles from "./ViewBoundary.module.css";

interface ViewBoundaryProps {
  /** The view's name in the log, such as "sequence editor". */
  name: string;
  resetKeys?: readonly unknown[];
  onReset?(): void;
  page?: boolean;
  children: ReactNode;
}

interface ViewBoundaryState {
  // Wrap the thrown value because JavaScript can throw null or undefined.
  error: { value: unknown } | null;
}

/**
 * Replace a crashed view with recovery controls and log the error.
 *
 * Reset when resetKeys change, such as when Details shows another sound.
 * A lazy view uses onReset to retry its chunk. Page boundaries cover the
 * whole window including its title bar.
 */
export class ViewBoundary extends Component<ViewBoundaryProps, ViewBoundaryState> {
  override state: ViewBoundaryState = { error: null };

  static getDerivedStateFromError(error: unknown): ViewBoundaryState {
    return { error: { value: error } };
  }

  override componentDidCatch(error: unknown, info: ErrorInfo): void {
    try {
      const report = boundaryReport(this.props.name, error, info.componentStack);
      void window.desktop.logPageError(report).catch(() => {});
    } catch {
      // No host to log to. React already logged it to the console.
    }
  }

  override componentDidUpdate(previous: ViewBoundaryProps): void {
    if (this.state.error && keysChanged(previous.resetKeys, this.props.resetKeys)) {
      this.reset();
    }
  }

  reset = (): void => {
    this.props.onReset?.();
    this.setState({ error: null });
  };

  override render(): ReactNode {
    const { error } = this.state;
    if (!error) {
      return this.props.children;
    }

    return <ViewError name={this.props.name} error={error.value} page={this.props.page} retry={this.reset} />;
  }
}

interface ViewErrorProps {
  name: string;
  error: unknown;
  page?: boolean;
  retry(): void;
}

function ViewError({ name, error, page, retry }: ViewErrorProps): ReactElement {
  const chunk = isChunkLoadError(error);
  const message = errorText(error);
  const hint = viewFailedHint(chunk);
  const offerReload = chunk || Boolean(page);
  const offerReport = !chunk && canReport();

  const reload = (): void => {
    window.location.reload();
  };

  const report = (): void => {
    reportProblem({ error: { text: message, details: boundaryReport(name, error) } });
  };

  return (
    <div className={styles.boundary} data-page={page || undefined} role="alert">
      {/* Keep the window draggable while its usual title bar is unmounted. */}
      {page && <div className={styles.titleBar} data-titlebar aria-hidden="true" />}
      <div className={styles.card}>
        <ViewErrorIcon className={styles.icon} />
        <h2>View error</h2>
        <p className={styles.message}>{message}</p>
        <p className={styles.hint}>{hint}</p>
        <div className={styles.actions}>
          <button type="button" onClick={retry} data-primary={!chunk || undefined}>
            Retry
          </button>
          {offerReload && (
            <button type="button" onClick={reload} data-primary={chunk || undefined}>
              Reload window
            </button>
          )}
          {offerReport && (
            <button type="button" onClick={report}>
              Report…
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
