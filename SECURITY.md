# Security policy

## Reporting a vulnerability

Please report security problems **privately**, never in a public issue, pull request or discussion.

Open the **Security** tab of this repository on GitHub and choose **Report a vulnerability**. Only the maintainer can see the report.

Please include:

- what the problem is and what it could affect;
- the steps to reproduce it;
- the request ID shown in the error message, if there is one.

Do not include real personal data, passwords or tokens in the report.

## What to expect

The maintainer confirms the report, keeps you informed while it is being fixed, and tells you when the fix is published. Please give the maintainer reasonable time to publish the fix before sharing any details.

## Testing rules

- Use only the demo accounts and the test data.
- Do not try to access or change other people's data.
- Do not run load tests, denial-of-service tests or automated scanners against the deployed site.
- Do not test third-party services through this project (Vercel, Neon, Auth0, Mercado Pago or GitHub). Report problems in those services to their own security teams.

## Supported version

Only the version currently deployed from the `main` branch receives security fixes.
