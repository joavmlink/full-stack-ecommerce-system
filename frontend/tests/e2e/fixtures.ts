import { test as base, expect } from '@playwright/test';

type Options = {
  // Problems a test causes on purpose; every other one fails the test. A single RegExp,
  // because test.use() reads an array value as a [value, settings] pair.
  allowedProblems: RegExp | null;
};

export function anyOf(...patterns: RegExp[]): RegExp {
  return new RegExp(patterns.map((pattern) => `(?:${pattern.source})`).join('|'));
}

// Reports CSP violations as console errors, so the watchdog below catches them.
const CSP_LISTENER = `
  document.addEventListener('securitypolicyviolation', (event) => {
    console.error('CSP violation: ' + event.violatedDirective + ' blocked ' + event.blockedURI);
  });
`;

export const test = base.extend<Options & { problemWatch: void }>({
  allowedProblems: [null, { option: true }],
  problemWatch: [
    async ({ page, allowedProblems }, use) => {
      const problems: string[] = [];
      const report = (problem: string) => {
        if (!allowedProblems?.test(problem)) problems.push(problem);
      };
      await page.addInitScript({ content: CSP_LISTENER });
      page.on('console', (message) => {
        if (message.type() === 'error') report(`console.error: ${message.text()}`);
      });
      page.on('pageerror', (error) => report(`uncaught exception: ${error.message}`));
      page.on('requestfailed', (request) => {
        report(`request failed: ${request.method()} ${request.url()} (${request.failure()?.errorText ?? 'unknown'})`);
      });
      page.on('response', (response) => {
        if (response.status() >= 400) {
          report(`HTTP ${response.status()}: ${response.request().method()} ${response.url()}`);
        }
      });

      await use();

      expect(problems, 'the browser reported unexpected problems').toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };
