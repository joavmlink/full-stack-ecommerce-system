import { fileURLToPath } from 'node:url';
import { e2eConfig, TEST_BACKEND_ENV } from './tests/e2e/shared-config';

// Dedicated ports, so a normal `npm run dev` (5173 and 3000) can keep running.
const BACKEND_PORT = 3101;
const FRONTEND_PORT = 5174;

export default e2eConfig({
  name: 'dev',
  baseURL: `http://127.0.0.1:${FRONTEND_PORT}`,
  // Dev mode serves no vercel.json headers and has no built chunks.
  testIgnore: ['prod/**', 'built/**'],
  webServer: [
    {
      command: 'node --import tsx src/index.ts',
      cwd: fileURLToPath(new URL('../backend', import.meta.url)),
      env: { ...TEST_BACKEND_ENV, PORT: String(BACKEND_PORT) },
      url: `http://127.0.0.1:${BACKEND_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `vite --host 127.0.0.1 --port ${FRONTEND_PORT} --strictPort`,
      env: { BACKEND_PORT: String(BACKEND_PORT) },
      url: `http://127.0.0.1:${FRONTEND_PORT}`,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
