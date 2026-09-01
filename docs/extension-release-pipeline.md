# Browser extension release pipeline

The `Sync upstream main` workflow runs weekly and can also be started manually.
It checks the fork's `main`, merges `upstream/main`, removes the
`bitwarden_license/` source tree, runs the OSS boundary guard, and opens a pull
request with generated `apps/browser/release-notes.md`.

The `Build and publish browser extensions` workflow runs after changes land on
`main`. It runs lint, tests, the OSS boundary checks, and both production
packages before a protected `browser-stores` environment can publish them.

Configure these repository/environment values before enabling publishing:

- Secrets: `CHROME_CLIENT_ID`, `CHROME_CLIENT_SECRET`, `CHROME_REFRESH_TOKEN`,
  `FIREFOX_AMO_ISSUER`, `FIREFOX_AMO_SECRET`.
- Variables: `CHROME_PUBLISHER_ID`, `CHROME_EXTENSION_ID`, `FIREFOX_AMO_ADDON`.

The Chrome OAuth principal must own the item and have the Chrome Web Store API
scope. The Firefox AMO account must be an author of the add-on. Configure at
least one required reviewer in the `browser-stores` environment; the release
job submits only after all validation jobs pass.

The upstream merge intentionally fails on conflicts instead of guessing at
feature semantics. The OSS boundary check also fails on restricted imports, so
those cases require a reviewed change to the fork before publishing.
