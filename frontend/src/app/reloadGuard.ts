export const RELOAD_GUARD_KEY = 'e-commerce-system:chunk-reload-at';
export const RELOAD_WINDOW_MS = 10_000;

export type KeyValueStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

// Whether a failed chunk may reload the page: at most once per window, so a chunk that
// keeps failing shows the error screen instead of reloading in a loop. Without usable
// storage the loop cannot be prevented, so it never reloads.
export function claimReload(
  storage: KeyValueStorage | undefined,
  now: number,
  windowMs: number = RELOAD_WINDOW_MS,
): boolean {
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(RELOAD_GUARD_KEY));
    const elapsed = now - last;
    // A negative elapsed time means the clock moved back: treat the window as expired.
    if (Number.isFinite(last) && last > 0 && elapsed >= 0 && elapsed < windowMs) return false;
    storage.setItem(RELOAD_GUARD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}
