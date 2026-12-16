import js from '@eslint/js';
import { defineConfig } from 'eslint/config';
import reactHooks from 'eslint-plugin-react-hooks';
import tseslint from 'typescript-eslint';

const nodeScriptGlobals = {
  AbortSignal: 'readonly',
  Buffer: 'readonly',
  URL: 'readonly',
  console: 'readonly',
  fetch: 'readonly',
  process: 'readonly',
  setTimeout: 'readonly',
  clearTimeout: 'readonly',
};

// Matches "../<another module>/<file>" except that module's index.js.
const moduleBoundary = {
  regex: String.raw`^\.\./(?!\.)[^/]+/(?!index\.js$)`,
  message: 'Import another module only through its public index.js, never its internal files.',
};

const sizeLimits = {
  'max-lines': ['warn', { max: 300, skipBlankLines: true, skipComments: true }],
  'max-lines-per-function': ['warn', { max: 40, skipBlankLines: true, skipComments: true }],
  complexity: ['warn', 10],
};

export default defineConfig(
  {
    ignores: ['**/node_modules/', '**/dist/', '**/coverage/', 'frontend/test-results*/', 'frontend/playwright-report/'],
  },
  js.configs.recommended,
  {
    files: ['**/*.{js,mjs}'],
    languageOptions: { globals: nodeScriptGlobals },
    rules: sizeLimits,
  },
  {
    files: ['**/*.{ts,tsx}'],
    extends: [tseslint.configs.recommendedTypeChecked],
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      ...sizeLimits,
      '@typescript-eslint/consistent-type-imports': 'error',
      // The test runner tracks the promises that describe() and test() return.
      '@typescript-eslint/no-floating-promises': [
        'error',
        {
          allowForKnownSafeCalls: [
            { from: 'package', package: 'node:test', name: ['describe', 'suite', 'test', 'it'] },
          ],
        },
      ],
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
    },
  },
  {
    // A module only uses another module's public interface (its index.js). Shared layers
    // reached with "../../" (db, errors, middlewares, lib) are allowed.
    files: ['backend/src/modules/**/*.ts'],
    rules: {
      'no-restricted-imports': 'off',
      '@typescript-eslint/no-restricted-imports': ['error', { patterns: [moduleBoundary] }],
    },
  },
  {
    // Controllers and routes stay thin: only models run database code. Importing the
    // Pool type is allowed, since types do not exist at runtime.
    files: ['backend/src/modules/**/controller.ts', 'backend/src/modules/**/routes.ts'],
    rules: {
      '@typescript-eslint/no-restricted-imports': [
        'error',
        {
          patterns: [
            { group: ['**/db/*'], allowTypeImports: true, message: 'Only models may import the database layer.' },
            moduleBoundary,
          ],
        },
      ],
    },
  },
  {
    // React's rules of hooks and the compiler-safety checks for browser code.
    files: ['frontend/src/**/*.{ts,tsx}'],
    extends: [reactHooks.configs.flat.recommended],
  },
  {
    files: ['**/tests/**', 'scripts/tests/**'],
    rules: { 'max-lines-per-function': 'off', 'max-lines': 'off' },
  },
);
