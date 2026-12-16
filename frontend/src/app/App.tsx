import { lazy, Suspense } from 'react';
import { Link, Route, Routes, useLocation } from 'react-router';
import { DemoBanner } from '../shared/ui/DemoBanner';
import { ErrorBoundary } from './ErrorBoundary';
import { PageFallback } from './PageFallback';

// One page = one chunk: each page downloads only when it is visited.
const HomePage = lazy(() => import('../features/home/HomePage'));
const NotFoundPage = lazy(() => import('../features/not-found/NotFoundPage'));

export function App() {
  const { pathname } = useLocation();

  return (
    <div className="flex min-h-dvh flex-col bg-white text-slate-900">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-10 focus:rounded-md focus:bg-white focus:px-3 focus:py-2 focus:shadow"
      >
        Skip to content
      </a>
      <DemoBanner />
      <header className="border-b border-slate-200">
        <nav aria-label="Main" className="mx-auto flex max-w-6xl items-center px-4 py-3">
          <Link to="/" className="text-lg font-semibold text-slate-900 hover:text-blue-800">
            Storefront
          </Link>
        </nav>
      </header>
      <main id="main" tabIndex={-1} className="flex-1 focus:outline-none">
        {/* The boundary wraps Suspense so a chunk that fails to load shows the recovery
            screen; key={pathname} resets it on navigation. */}
        <ErrorBoundary key={pathname}>
          <Suspense fallback={<PageFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </ErrorBoundary>
      </main>
    </div>
  );
}
