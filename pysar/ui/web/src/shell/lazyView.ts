// React.lazy with preload and retry, for views in their own chunk like the sequence editor.
//
// preload() early so a later rebuild can't make the chunk unloadable (boundaryModel.ts). React
// keeps a failed lazy component failed forever. retry() swaps in a fresh one, and the
// surrounding ViewBoundary calls it.
import { createElement, lazy, type ComponentType, type LazyExoticComponent } from "react";

export interface LazyView<P extends object> {
  /** Suspends until the chunk has loaded */
  View: ComponentType<P>;
  /** Starts loading the chunk. Failures are ignored. */
  preload(): void;
  /** After a failed load, makes the next render load the chunk again. No-op otherwise. */
  retry(): void;
}

export function lazyView<P extends object>(load: () => Promise<ComponentType<P>>): LazyView<P> {
  let loading: Promise<ComponentType<P>> | null = null;
  let failed = false;
  const fetch = () => loading ??= load().then(component => { failed = false; return component; }, (error: unknown) => {
    loading = null;
    failed = true;
    throw error;
  });
  const make = () => lazy(() => fetch().then(component => ({ default: component })));
  let current: LazyExoticComponent<ComponentType<P>> = make();
  function View(props: P) {
    return createElement(current as ComponentType<P>, props);
  }
  return {
    View,
    preload: () => { fetch().catch(() => {}); },
    retry: () => {
      if (!failed) return;
      failed = false;
      current = make();
    },
  };
}
