// Preload views before a later rebuild can remove their unloaded chunks. An
// error boundary's Retry calls retry() to replace a view whose load failed.

import { type ComponentType, createElement, lazy, type ReactElement } from "react";

/** A deferred view with control over when its chunk loads. */
export interface LazyView<P extends object> {
  /** Suspends until the chunk has loaded. */
  View: ComponentType<P>;

  /** Start loading the chunk. Failures are ignored. */
  preload(): void;

  /** Retry a failed load on the next render. Otherwise do nothing. */
  retry(): void;
}

/** Share one pending load between preloading and rendering the view. */
export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): LazyView<P> {
  let loading: Promise<ComponentType<P>> | null = null;
  let failed = false;

  const loadOnce = (): Promise<ComponentType<P>> => {
    loading ??= load().then(
      component => {
        failed = false;

        return component;
      },
      (error: unknown) => {
        loading = null;
        failed = true;

        throw error;
      },
    );

    return loading;
  };

  const loadModule = (): Promise<{ default: ComponentType<P> }> => {
    return loadOnce().then(component => ({ default: component }));
  };

  let current = lazy(loadModule);

  function View(props: P): ReactElement {
    return createElement<P>(current, props);
  }

  return {
    View,
    preload: () => {
      // The rendered view reports failures through its error boundary.
      void loadOnce().catch(() => {});
    },
    retry: () => {
      if (!failed) {
        return;
      }

      // React caches a lazy component's rejection for its entire lifetime.
      failed = false;
      current = lazy(loadModule);
    },
  };
}
