import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { backendPort } from './vite/backendPort.ts';
import { vercelPreview } from './vite/vercelPreview.ts';

const fromHere = (relativePath: string) => fileURLToPath(new URL(relativePath, import.meta.url));

// The app always calls the relative /api; locally Vite forwards it to the backend.
const apiProxy = { '/api': { target: `http://127.0.0.1:${backendPort(process.env)}` } };

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    vercelPreview({ vercelJsonPath: fromHere('../vercel.json'), distDirectory: fromHere('./dist') }),
  ],
  // 127.0.0.1, not localhost: on Windows localhost can resolve to ::1 and stall Chromium.
  // strictPort: CORS allows one exact origin, so a silent port change must fail instead.
  server: { host: '127.0.0.1', port: 5173, strictPort: true, proxy: apiProxy },
  preview: { host: '127.0.0.1', port: 4173, strictPort: true, proxy: apiProxy },
});
