# Deployment and access

The Vercel project is connected to this repository's `main` branch.

## Private workspace

The dashboard requires a workspace password. The session cookie is HttpOnly, Secure, SameSite=Lax and expires after seven days.

## GitHub source access

The public `my-novels` repository can be synchronized without a token. The two prompt repositories are private, so connect a fine-grained token from the dashboard Settings page.

The token is held in the current browser session only. It is not stored in Vercel environment variables or committed to this repository.

## Encrypted release state

Author approval overrides, WebNovel listing details, chapter publication records, contract metadata, reboot records and dashboard activity are serialized to `data/release-state.enc.json` only after AES-256-GCM encryption. The decryption key is stored as a sensitive Vercel environment variable and is never committed.

Without an authenticated GitHub token with Contents write access to this repository, changes remain local to the current browser.

## Publishing boundary

The app does not automate WebNovel publishing. The author performs platform publication and then records the confirmation in the dashboard.
