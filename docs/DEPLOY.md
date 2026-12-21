# Deploying

These are my notes for deploying the tool. The calculator on its own needs nothing but static hosting. The server is optional; it adds the clinician sign-off registry and the feedback API.

| Part | Where | Needed for |
|---|---|---|
| `dist/index.html`, `signoff.html`, `FEEDBACK_TERMS.html`, `PRIVACY.html` | GitHub Pages (or any static host, or a file on a USB stick) | The calculator |
| `dist/vendor/` (pdf.js, Tesseract, ~13 MB, built by `npm install && node calculator/build.mjs`) | Same host as the page | Reading PDFs and photos |
| `server/` (Worker + D1 + `admin.html`) | Cloudflare | Sign-offs, feedback, admin |
| `scripts/`, `.github/workflows/` | GitHub Actions | Release checks, daily audit anchoring |

## Before anything is public

1. Replace `privacy@YOUR-DOMAIN` in `FEEDBACK_TERMS.md` and `PRIVACY.md` with a real address, and `security@YOUR-DOMAIN` in `SECURITY.md`. `node scripts/check-release.mjs --deploy` refuses to deploy until you do. Have both documents reviewed by someone who knows India's DPDP Act 2023 (and GDPR if you will have EU/UK users).
2. Replace `YOURNAME` in `.github/CODEOWNERS`, `CITATION.cff`, `README.md`, `.github/ISSUE_TEMPLATE/config.yml` and `calculator/src/index.html` (`repoUrl`).
3. `node calculator/build.mjs`, then commit `dist/`. CI fails if `dist/` is out of date.

## 1. Calculator only (GitHub Pages)

1. Push the repository to GitHub (public, so clinicians can read the source).
2. Settings → Pages → Source: **GitHub Actions**. `pages.yml` builds, tests, runs the release check and publishes the pages together with `vendor/`.
3. With no server, leave `feedbackUrl` empty in `calculator/src/index.html`. The feedback box then offers **Save as file** only.

## 2. Server (Cloudflare)

From `server/`:

1. `npm install`
2. **D1:** `npx wrangler d1 create retic-workup` → copy `database_id` into `wrangler.toml`, then `npx wrangler d1 execute retic-workup --remote --file=schema.sql`.
   Upgrading a v0.1.0 database instead? Run `migrations/0002_signoff_controls.sql` (if not done yet), then `migrations/0003_feedback.sql`.
3. **Signing key:** from the repository root, `node scripts/gen-keys.mjs`.
   - `npx wrangler secret put SIGNING_KEY_JWK` → paste the PRIVATE line.
   - Paste the PUBLIC line into `server/wrangler.toml` (`PUBLIC_KEY_JWK`), into `calculator/src/signoff.html` (`REGISTRY_CONFIG.publicKeyJwk`), and save it as `anchors/public-key.jwk`.
   - Keep the private key in a password manager. Publish the 12-character key ID somewhere separate.
4. **Turnstile:** create a site that allows your Pages hostname.
   - Put the site key in `calculator/src/index.html` (`turnstileSiteKey`, for feedback) and `calculator/src/signoff.html` (for sign-offs).
   - Run `npx wrangler secret put TURNSTILE_SECRET`.
5. **Email (Resend), for sign-off codes:** verify a sending domain, run `npx wrangler secret put RESEND_API_KEY`, and set `MAIL_FROM`.
6. `npx wrangler secret put IP_SALT` (any long random string).
7. **Admin login (Cloudflare Access):** protect `/admin.html` and `/api/admin/*` (this includes `/api/admin/feedback*`). Allow only named administrators and require MFA. Fill `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN` and `ADMIN_EMAILS`. Do **not** protect `/api/identity`, `/api/feedback` or `/api/feedback/summary`.
8. In `wrangler.toml` set:
   - `ALLOWED_ORIGINS` (your Pages origin)
   - `PUBLIC_API_URL` (the Worker address)
   - `ANCHOR_URL`
   - `CURRENT_BUILD_HASH`: the content of `dist/BUILD_HASH`
   - `FEEDBACK_TURNSTILE = "on"`
9. Set `API_BASE` in `calculator/src/signoff.html` and `feedbackUrl` in `calculator/src/index.html` (`https://<worker>/api/feedback`). Rebuild, commit `dist/`, then deploy.

## 3. GitHub settings

1. Settings → Secrets and variables → Actions → **Variables**: `API_BASE` = Worker address (used by `anchor.yml`).
2. Settings → Environments → **production**:
   - add yourself as a required reviewer;
   - add the secrets `CLOUDFLARE_API_TOKEN` (Workers + D1 edit only) and `CLOUDFLARE_ACCOUNT_ID`.
   `worker.yml` deploys only after your approval.
3. Settings → Branches → protect `main`: require pull requests, review from Code Owners and the **Checks** status, and block force pushes.
4. Run **Anchor audit log** once by hand. It creates the `audit-anchors` branch. Protect that branch against force pushes and deletion.

## Every release

1. Edit sources, then `npm test` and `cd server && npm test`.
2. `node calculator/build.mjs`, then copy `dist/BUILD_HASH` into `CURRENT_BUILD_HASH` in `server/wrangler.toml`.
3. Commit, open a pull request, merge. Pages and the Worker deploy, gated by the release check.
4. A new fingerprint starts a new sign-off count. Feedback on older builds stays, marked "not current".

## Daily operation

- **Sign-offs:** admin page → Pending: check the register, confirm identity through a separate channel, then approve or reject with a reason.
- **Feedback:** admin page → Feedback: agreement per pattern, recent messages, export (JSONL/CSV) and deletion. Every export and deletion is written to the audit log. See [FEEDBACK_DATA.md](FEEDBACK_DATA.md).
- A failed **Anchor audit log** run means the database history changed after it was anchored. Investigate before approving anything.

## Local testing

```sh
cd server
cp .dev.vars.example .dev.vars        # fill in a TEST key
npx wrangler d1 execute retic-workup --local --file=schema.sql
npx wrangler dev
```

In dev only, the Turnstile token `DEV-TURNSTILE-PASS` passes, and email codes are printed to the console.

## Known limits

- **Signing key.** The key is a Worker secret, so a compromised Cloudflare account could sign a false registry. Mitigations: MFA, Worker deploys only through the protected GitHub environment, a narrowly scoped token, and daily anchors. For hardware-grade protection, sign with a cloud KMS; only `signText()` changes.
- **Identity checks** depend on the administrator's judgement of the source page.
- **Feedback identifier checks** catch common patterns only (emails, long numbers, dates, ID keywords). They cannot recognise a patient's name. The consent box and the delete function cover the rest.
- **Lab profiles** live in each browser's local storage. Clearing browser data removes them; export them to keep a copy.
