import { Link } from 'react-router';

export default function NotFoundPage() {
  return (
    <section data-testid="not-found-page" className="mx-auto max-w-xl px-4 py-16 text-center">
      <title>Page not found · Storefront (demo)</title>
      <h1 className="text-3xl font-semibold">Page not found</h1>
      <p className="mt-3 text-slate-700">The page you are looking for does not exist or was moved.</p>
      <Link to="/" className="mt-6 inline-block font-medium text-blue-700 underline hover:text-blue-900">
        Go to the home page
      </Link>
    </section>
  );
}
