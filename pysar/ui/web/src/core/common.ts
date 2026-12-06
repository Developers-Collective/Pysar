declare global {
  interface Navigator {
    /** User-Agent Client Hints. Only Chromium webviews have them. */
    userAgentData?: { platform?: string };
  }
}

/** Extract a display string from any thrown value. */
export const errorMessage = (reason: unknown): string => (reason instanceof Error ? reason.message : String(reason));

/** Return HostError.details for the Details disclosure, if present. */
export const errorDetails = (reason: unknown): string | undefined =>
  reason instanceof Error && "details" in reason && typeof reason.details === "string" ? reason.details : undefined;

export const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));

/**
 * Detect the host OS ("win32", "darwin" or "linux") from window or navigator.
 *
 * Returns "win32" when window is absent so Node tests get consistent shortcuts.
 */
export function detectPlatform(): string {
  if (typeof window === "undefined") {
    return "win32";
  }

  if (window.desktop?.platform) {
    return window.desktop.platform;
  }

  const nav = typeof navigator === "undefined" ? undefined : navigator;
  const reported = nav?.userAgentData?.platform || nav?.platform || "";
  if (/^win/i.test(reported)) {
    return "win32";
  }

  if (/^mac/i.test(reported)) {
    return "darwin";
  }

  return "linux";
}

/** Return true on macOS, or false in Node tests without a window mock. */
export const isMac = (): boolean => detectPlatform() === "darwin";

const INLINE_ARTWORK = /^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

/** Return icon if it's inline PNG or JPEG artwork. Other sources give null. */
export function gameIconSource(icon: string | null | undefined): string | null {
  if (!icon || !INLINE_ARTWORK.test(icon)) {
    return null;
  }

  return icon;
}
