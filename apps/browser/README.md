[![Github Workflow build browser on main](https://github.com/bitwarden/clients/actions/workflows/build-browser.yml/badge.svg?branch=main)](https://github.com/bitwarden/clients/actions/workflows/build-browser.yml?query=branch:main)
[![Crowdin](https://d322cqt584bo4o.cloudfront.net/bitwarden-browser/localized.svg)](https://crowdin.com/project/bitwarden-browser)

# Bitwarden Browser Extension

<a href="https://chromewebstore.google.com/detail/bitwarden-free-password-m/nngceckbapebfimnlniiiahkandclblb" target="_blank"><img src="https://imgur.com/3C4iKO0.png" width="64" height="64"></a>
<a href="https://addons.mozilla.org/firefox/addon/bitwarden-password-manager/" target="_blank"><img src="https://imgur.com/ihXsdDO.png" width="64" height="64"></a>
<a href="https://microsoftedge.microsoft.com/addons/detail/bitwarden-free-password/jbkfoedolllekgbhcbcoahefnbanhhlh" target="_blank"><img src="https://imgur.com/vMcaXaw.png" width="64" height="64"></a>
<a href="https://addons.opera.com/extensions/details/bitwarden-free-password-manager/" target="_blank"><img src="https://imgur.com/nSJ9htU.png" width="64" height="64"></a>
<a href="https://bitwarden.com/download/" target="_blank"><img src="https://imgur.com/ENbaWUu.png" width="64" height="64"></a>
<a href="https://chromewebstore.google.com/detail/bitwarden-free-password-m/nngceckbapebfimnlniiiahkandclblb" target="_blank"><img src="https://imgur.com/EuDp4vP.png" width="64" height="64"></a>
<a href="https://chromewebstore.google.com/detail/bitwarden-free-password-m/nngceckbapebfimnlniiiahkandclblb" target="_blank"><img src="https://imgur.com/z8yjLZ2.png" width="64" height="64"></a>
<a href="https://addons.mozilla.org/firefox/addon/bitwarden-password-manager/" target="_blank"><img src="https://imgur.com/MQYBSrD.png" width="64" height="64"></a>

The Bitwarden browser extension is written using the Web Extension API and Angular.

![My Vault](https://raw.githubusercontent.com/bitwarden/brand/main/screenshots/web-browser-extension-generator.png)

## Custom features

This fork includes the following browser-extension customizations:

- Chrome and Firefox open the extension in a large right-side panel instead of the standard toolbar popup modal.
- The vault header includes a `Generate` button next to `New`.
- `Generate` creates a new login using the current page domain, prefills the username from a default email configured in `Settings -> Autofill`, generates a password from the existing password generator settings, saves the item, and autofills the active page.
- Chrome and Firefox include `Settings -> Secondary vault backup` for one-way backups between two independently signed-in accounts on different HTTPS servers. Either account may use Bitwarden cloud or a self-hosted server such as Vaultwarden.

### Secondary vault backup

Only the primary is guaranteed to be the source of truth. The secondary is a best-effort backup.

Sign in to both accounts using the account switcher, unlock both, then select their roles in the backup settings. Data is decrypted in memory and re-encrypted for the secondary account; credentials and decrypted vault data are never stored in backup checkpoints. The active account does not need to be switched during backup.

Personal vault items (including passkeys), folders, and attachments are included. Organization-owned items, organization configuration, Sends, account settings, and items already in trash when backup first runs are excluded. Primary deletions and removed attachments are deliberately retained on the secondary for recovery. Managed backup items are overwritten from the primary if the secondary changes; unrelated secondary records are preserved. Use a dedicated secondary account when possible.

The extension attempts backups at startup, after sync and item changes, and every five minutes while the browser is running. Both accounts must remain signed in and unlocked. Failures use persistent exponential backoff with jitter, capped at approximately one hour; `Back up now` bypasses the delay. The settings page shows incomplete attempts and the last successful backup. A primary outage never promotes the secondary or drives writes from cached primary data.

Encrypted write-ahead checkpoints recover interrupted creates and uploads, including responses lost after server commit. These checkpoints belong to this browser profile: clearing extension storage loses the mapping and may create duplicate backup records on the next setup. There is no distributed transaction between servers, and independent browser profiles should not manage the same backup pair concurrently. Backups are not version history, automatic failover, or a substitute for server backups. Restore by signing in to the secondary and reviewing/copying the retained data explicitly.

Attachment replication uses the existing Bitwarden upload abstraction and Vaultwarden's [v2 attachment API](https://github.com/dani-garcia/vaultwarden/blob/main/src/api/core/ciphers.rs). Secondary server capabilities, storage limits, and attachment permissions still apply; unsupported records leave the backup incomplete and retryable.

## Documentation

Please refer to the [Browser section](https://contributing.bitwarden.com/getting-started/clients/browser/) of the [Contributing Documentation](https://contributing.bitwarden.com/) for build instructions, recommended tooling, code style tips, and lots of other great information to get you started.
