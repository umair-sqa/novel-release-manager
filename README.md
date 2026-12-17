# Novel Release Manager

A private-use publishing operations dashboard for the WebNovel portfolio.

## Architecture

- GitHub `umair-sqa/my-novels` is the manuscript source of truth.
- `umair-sqa/novel-prompt-book` and `umair-sqa/novel-review-prompt-book` supply the writing and editorial workflow references.
- This repository hosts the dashboard and an encrypted release-state record.
- WebNovel publication is manual. The dashboard records and reconciles publication confirmations; it does not publish chapters.
- The Chapter Manager includes a formatted, read-only chapter reader that loads chapter Markdown from the canonical `main` branch and supports previous/next navigation.

## Deploy

The project is a static HTML application with Vercel Node.js functions under `/api`.

Required Vercel environment variables:
- `APP_ACCESS_PASSWORD`: password used to enter the dashboard.
- `SESSION_SECRET`: long random secret used to sign the HttpOnly session cookie.
- `STATE_ENCRYPTION_KEY`: base64-encoded 32-byte AES-256 key used to encrypt release metadata before it is stored in this public repository.

The app uses a fine-grained GitHub personal access token supplied in the browser session (never stored by the server) to read the two private prompt repositories and write encrypted release metadata to this repository.

Recommended token repository access:
- `novel-prompt-book`: Contents read-only.
- `novel-review-prompt-book`: Contents read-only.
- `my-novels`: Contents read-only (public; optional).
- `novel-release-manager`: Contents read and write.

The dashboard deliberately distinguishes manuscript presence, editorial gate, author approval, canon promotion, and external publication. A missing WebNovel confirmation is displayed as **Unverified**, not as unpublished.

## Public reader (`/read`)

A public, no-login reading site lives at `/read`. It lists every novel that has at least one chapter toggled **Released** in the dashboard and serves only those chapters' text; approvals, schedules, contracts and activity never leave the server. Data comes from `GET /api/public` (catalog) and `GET /api/public?novel=<id>&chapter=<n>` (one released chapter), cached at the edge for about five minutes.

Releases appear publicly only after the dashboard has saved them to the encrypted GitHub state file. Optionally set `GITHUB_READ_TOKEN` (a read-only fine-grained token) in Vercel to avoid GitHub's anonymous rate limit.
