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

## Deploying Chrome locally

Run this from the repository root:

```sh
npm run deploy:chrome
```

This creates `apps/browser/dist/dist-chrome.zip` and submits it to the Chrome
Web Store for review. The command reads a root `.env` file when running on
Node.js 24 or newer, or you can export the variables in your shell.

Chrome can use either a service-account key or an OAuth refresh token. Both
methods require these variables:

- `CHROME_PUBLISHER_ID`: publisher ID from the Chrome Web Store Developer
  Dashboard.
- `CHROME_EXTENSION_ID`: the extension's 32-character item ID from its store
  URL or Developer Dashboard.

For a service-account key (recommended for this repository), set:

- `CHROME_SERVICE_ACCOUNT_KEY_FILE`: path to a local Google service-account
  JSON key, relative to the repository root or absolute.

Add the service account's email address in the Chrome Web Store Developer
Dashboard's **Account** section and enable the Chrome Web Store API in its
Google Cloud project. A publisher can have only one configured service account.

For OAuth refresh-token authentication, set:

- `CHROME_CLIENT_ID`: OAuth 2.0 client ID.
- `CHROME_CLIENT_SECRET`: OAuth 2.0 client secret for that client.
- `CHROME_REFRESH_TOKEN`: refresh token authorized for the Chrome Web Store
  API scope.

To create the OAuth values, enable **Chrome Web Store API** in a Google Cloud
project, configure the OAuth consent screen, and create an OAuth client with
application type **Web application**. Add
`https://developers.google.com/oauthplayground` as an authorized redirect URI.
In [Google OAuth Playground](https://developers.google.com/oauthplayground),
choose **Use your own OAuth credentials**, enter the client ID and secret, use
the scope `https://www.googleapis.com/auth/chromewebstore`, authorize the
Chrome Web Store account, and exchange the authorization code for tokens. Save
the returned refresh token as `CHROME_REFRESH_TOKEN`.

The Google account used in OAuth must have access to the target publisher and
the item, and 2-step verification must be enabled. In the Developer Dashboard,
open the target publisher to copy `CHROME_PUBLISHER_ID`; copy
`CHROME_EXTENSION_ID` from the extension's item URL.

For local service-account use, create `.env` in the repository root (do not
commit it):

```dotenv
CHROME_SERVICE_ACCOUNT_KEY_FILE=saigon-safe-f8f95f555758.json
CHROME_PUBLISHER_ID=your-publisher-id
CHROME_EXTENSION_ID=your-extension-id
```

Alternatively, use OAuth credentials:

```dotenv
CHROME_CLIENT_ID=your-client-id.apps.googleusercontent.com
CHROME_CLIENT_SECRET=your-client-secret
CHROME_REFRESH_TOKEN=your-refresh-token
CHROME_PUBLISHER_ID=your-publisher-id
CHROME_EXTENSION_ID=your-extension-id
```

The `.env` file and service-account key are intentionally local-only. For
GitHub Actions, store the key in a secret rather than committing it.

## Deploying both stores locally

After setting both the Chrome variables above and the Firefox variables listed
at the top of this document, run either command from the repository root:

```sh
npm run deploy
# or
make deploy
```

Both archives are built first. The Chrome Web Store and AMO submissions then
run together; a failure from either store makes the command fail.

The upstream merge intentionally fails on conflicts instead of guessing at
feature semantics. The OSS boundary check also fails on restricted imports, so
those cases require a reviewed change to the fork before publishing.

## Firefox source archive

`npm run deploy:firefox` produces both files required by AMO:

- `apps/browser/dist/dist-firefox.zip`: the extension upload.
- `apps/browser/dist/firefox-amo-source-<version>.zip`: the source upload.

The publisher submits the source archive in the same AMO version-creation
request as the extension upload. The archive contains `SOURCE_PACKAGE.md` at
its root and the full workspace source under `source/`. It can be rebuilt with
only Node.js, npm, and the dependency versions pinned in `package-lock.json`.

To submit a prebuilt source archive from another path, set
`FIREFOX_SOURCE_ZIP` before running the publisher. This must correspond to the
same extension version as `FIREFOX_ZIP`.
