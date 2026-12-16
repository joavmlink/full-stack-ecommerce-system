import { claimReload, type KeyValueStorage } from './reloadGuard';

export const REFETCH_TIMEOUT_MS = 5_000;

const URL_OR_ASSET_PATH = /https?:\/\/[^\s'"]+|\/assets\/[^\s'"]+/g;

// The failed chunk's URL, read from the error of a failed dynamic import or preload.
// Only same-origin files under /assets/ are returned, so the refetch stays on this site.
export function failedChunkUrl(error: unknown, origin: string): string | undefined {
  const message = error instanceof Error ? error.message : typeof error === 'string' ? error : '';
  for (const [candidate] of message.matchAll(URL_OR_ASSET_PATH)) {
    try {
      const url = new URL(candidate, origin);
      if (url.origin === origin && url.pathname.startsWith('/assets/')) return url.href;
    } catch {
      // Not a URL: keep looking.
    }
  }
  return undefined;
}

export type RecoveryDependencies = {
  origin: string;
  storage: KeyValueStorage | undefined;
  now: () => number;
  refetch: (url: string) => Promise<unknown>;
  reload: () => void;
};

// Returns whether the page is being reloaded.
export async function recoverFromChunkError(error: unknown, deps: RecoveryDependencies): Promise<boolean> {
  const url = failedChunkUrl(error, deps.origin);
  // Refetch even when no reload follows: it replaces a cached 404 (assets are served
  // with "immutable"), so a later "Try again" can load the chunk.
  if (url) await deps.refetch(url).catch(() => undefined);
  if (!claimReload(deps.storage, deps.now())) return false;
  deps.reload();
  return true;
}

type BrowserWindow = {
  addEventListener(type: string, listener: (event: Event) => void): void;
  location: { origin: string; reload(): void };
  readonly sessionStorage: KeyValueStorage;
  fetch(url: string, init: RequestInit): Promise<unknown>;
};

function sessionStorageOf(win: BrowserWindow): KeyValueStorage | undefined {
  try {
    return win.sessionStorage;
  } catch {
    return undefined;
  }
}

// The error is not cancelled: if no reload happens, the import fails and the Error
// Boundary shows its recovery screen instead of a blank page.
export function installPreloadRecovery(win: BrowserWindow): void {
  win.addEventListener('vite:preloadError', (event) => {
    void recoverFromChunkError((event as Event & { payload?: unknown }).payload, {
      origin: win.location.origin,
      storage: sessionStorageOf(win),
      now: () => Date.now(),
      refetch: (url) => win.fetch(url, { cache: 'reload', signal: AbortSignal.timeout(REFETCH_TIMEOUT_MS) }),
      reload: () => win.location.reload(),
    });
  });
}
