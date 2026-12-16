import { useEffect, useState } from 'react';

export const FALLBACK_DELAY_MS = 300;

// Shown while a page's chunk downloads. It appears only after a short delay so fast
// loads do not flicker. The status region exists from the start (empty) because screen
// readers announce text added to an existing live region more reliably.
export function PageFallback() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setVisible(true), FALLBACK_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);

  return (
    <div role="status" data-testid="page-loading" className="flex justify-center px-4 py-16">
      {visible && (
        <>
          <span
            aria-hidden="true"
            className="size-8 animate-spin rounded-full border-4 border-slate-200 border-t-blue-700"
          />
          <span className="sr-only">Loading page…</span>
        </>
      )}
    </div>
  );
}
