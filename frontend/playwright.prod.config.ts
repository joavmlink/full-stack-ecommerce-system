import { fileURLToPath } from 'node:url';
import { e2eConfig, TEST_BACKEND_ENV } from './tests/e2e/shared-config';

// The production build: the compiled backend plus `vite preview`, which applies the
// headers and the /assets/ 404 rule from vercel.json, like Vercel.
const BACKEND_PORT = 3102;
const FRONTEND_PORT = 4174;

export default e2eConfig({
  name: 'prod',
  baseURL: `http://127.0.0.1:${FRONTEND_PORT}`,
  webServer: [
    {
      command: 'npm run build && node dist/index.js',
      cwd: fileURLToPath(new URL('../backend', import.meta.url)),
      env: { ...TEST_BACKEND_ENV, PORT: String(BACKEND_PORT) },
      url: `http://127.0.0.1:${BACKEND_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      command: `npm run build && vite preview --host 127.0.0.1 --port ${FRONTEND_PORT} --strictPort`,
      env: { BACKEND_PORT: String(BACKEND_PORT) },
      url: `http://127.0.0.1:${FRONTEND_PORT}`,
      reuseExistingServer: false,
      timeout: 120_000,
    },
  ],
});
