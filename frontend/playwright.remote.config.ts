import { e2eConfig } from './tests/e2e/shared-config';

// The smoke test against a deployed site. The URL comes from a process variable,
// never from a file, and must be https.
function remoteBaseUrl(value: string | undefined): string {
  if (!value || !URL.canParse(value) || new URL(value).protocol !== 'https:') {
    throw new Error('Set E2E_BASE_URL to the https:// address of the deployed site');
  }
  return new URL(value).origin;
}

export default e2eConfig({
  name: 'remote',
  baseURL: remoteBaseUrl(process.env.E2E_BASE_URL),
  // Failure simulations stay local: they are not for the live site.
  testIgnore: 'prod/**',
});
