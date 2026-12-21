# Reticulocyte CDS — verified sign-off registry (GitHub Pages + GitHub + Cloudflare)

**Layout.** The tool page (`public/index.html`) is published on **GitHub Pages**. The API (`src/index.js`), the D1 database and the
admin page (`public/admin.html`) run on **Cloudflare**. **GitHub Actions** checks every release and anchors the audit log daily.
The admin page is never published to GitHub Pages and is never allowed cross-origin.

## How a sign-off becomes public
1. A physician submits a review on the tool page (bot check, consent, current build only).
2. They confirm their inbox with a 6-digit code.
3. You (admin) check the **registration** on the council's own register.
4. You confirm **identity through a separate channel**. Choose one:
   - **Independent email:** send a link to an address *you* found on a hospital, university or council page. It must differ from the address the submitter typed, and free webmail is refused. The doctor clicks *Yes, this was me* or *No, this was not me*. "Not me" rejects the submission as impersonation.
   - **Phone call-back** to a number listed on a public page.
   - **Published institutional email:** the submitter's own address appears on an institutional page.

   Each method needs the https:// source page and goes into the audit log. **Approval is blocked until identity is confirmed.**
5. You approve, with a note and the register tick, or reject with a **reason**. The registry is re-signed either way.

## What is controlled, and how
| Risk | Control |
|---|---|
| Someone submits a real doctor's public registration number | Independent identity confirmation is required before approval (step 4); the published entry shows the method used |
| Objections quietly dropped | Every rejection is counted **publicly** in the signed registry, by build, verdict and reason. A "do not approve" verdict can only be rejected for identity, registration, duplicate or abuse reasons, never "other". Pending counts are public too. |
| Audit log rewritten by someone with database access | The database refuses UPDATE/DELETE on `audit_log`. Every day GitHub Actions fetches the signed audit head, checks all earlier anchors still match, and commits a new anchor to `anchors/audit-anchors.jsonl` on the `audit-anchors` branch. A rewrite makes that job fail (GitHub emails you), and the admin Audit tab shows "GitHub anchor mismatch". |
| "NMC" vs "National Medical Commission" listed twice | Council names map to one code (IN-NMC, IN-MMC, UK-GMC …, all Indian state councils included). Ambiguous names ("State Medical Council", "GMC" in India) are refused. Unrecognised councils need a code from you before approval. The admin also sees a "possible duplicate person" flag (same email, name or registration number on this build). |
| Public key swapped in the hosted page | `anchors/public-key.jwk` pins the key. The release check fails any Pages or Worker deploy whose page or `wrangler.toml` carries a different key. CODEOWNERS plus branch protection guard these files. |
| Mismatched build fingerprint | The release check fails if `CURRENT_BUILD_HASH` in `wrangler.toml` differs from the page's calculation engine, and prints the right value. |
| Private key committed by mistake | The release check fails if any committed file contains a private JWK. |

## Deploy
### Cloudflare (API, database, admin)
1. `npm install`
2. **D1:** `npx wrangler d1 create reticulocyte-cds` → copy `database_id` into `wrangler.toml`, then
   `npx wrangler d1 execute reticulocyte-cds --remote --file=schema.sql`
   *Upgrading an existing database instead?* Run `--file=migrations/0002_signoff_controls.sql` once. Existing approvals stay published and are shown as "legacy" verification until you re-check or revoke them.
3. **Signing key:** `node scripts/gen-keys.mjs`
   - `npx wrangler secret put SIGNING_KEY_JWK` → paste the PRIVATE line.
   - Paste the PUBLIC line into `wrangler.toml` (`PUBLIC_KEY_JWK`), into `public/index.html` (`REGISTRY_CONFIG.publicKeyJwk`) **and** save it as `anchors/public-key.jwk`.
   - Keep the private key in a password manager. Publish the 12-character key ID somewhere separate (e.g. your GitHub profile).
4. **Turnstile:** add a site and allow your Pages hostname (`YOURNAME.github.io`). Put the site key in `index.html` (`turnstileSiteKey`), then `npx wrangler secret put TURNSTILE_SECRET`.
5. **Email (Resend):** verify your sending domain, run `npx wrangler secret put RESEND_API_KEY`, and set `MAIL_FROM`.
6. `npx wrangler secret put IP_SALT` (any long random string).
7. **Admin login (Cloudflare Access):** protect `/admin.html` and `/api/admin/*`; allow only your email; require MFA. Fill `ACCESS_AUD`, `ACCESS_TEAM_DOMAIN`, `ADMIN_EMAILS`.
   Do **not** protect `/api/identity`: reviewers open that link.
8. In `wrangler.toml` set `ALLOWED_ORIGINS` (your Pages origin), `PUBLIC_API_URL` (your Worker address), and
   `ANCHOR_URL` (`https://raw.githubusercontent.com/YOURNAME/YOURREPO/audit-anchors/anchors/audit-anchors.jsonl`).
   Optional: `REQUIRE_INSTITUTIONAL_EMAIL = "true"` refuses gmail, yahoo and similar addresses at submission.
9. `npm run check` prints the build fingerprint → put it in `CURRENT_BUILD_HASH` → `npx wrangler deploy`.

### GitHub (Pages, checks, anchoring)
1. Set `API_BASE` in `public/index.html` to your Worker address (no trailing slash). Optionally set `anchorsUrl` to
   `https://github.com/YOURNAME/YOURREPO/commits/audit-anchors` so readers can see the anchor history.
2. Push this folder to a **public** repository (raw anchor URLs must be publicly readable). Replace `@YOURNAME` in `.github/CODEOWNERS`.
3. Settings → Pages → Source: **GitHub Actions**. `pages.yml` runs the release check, then publishes only `index.html`.
4. Settings → Secrets and variables → Actions → **Variables**: add `API_BASE` = your Worker address (for `anchor.yml`).
5. Settings → Environments → **production**: add yourself as a required reviewer, and add secrets `CLOUDFLARE_API_TOKEN`
   (Workers + D1 edit only) and `CLOUDFLARE_ACCOUNT_ID`. `worker.yml` then deploys only after your approval.
6. Settings → Branches → protect `main`: require pull requests, require review from Code Owners, require the
   "Release checks" status, block force pushes and deletions.
7. Run **Anchor audit log** once by hand (Actions tab → Run workflow). It creates the `audit-anchors` branch.
   Then protect `audit-anchors` too: **block force pushes and deletions** (no pull-request requirement, so the daily bot can commit).

## Daily operation
Open `https://<worker>/admin.html`. For each pending item: open the register link (step 1), confirm identity (step 2),
then approve or reject with a reason (step 3). The Audit tab shows "hash chain intact" and "GitHub anchors match".
A failed **Anchor audit log** run means the database history changed after it was anchored: investigate before approving anything.

## Tests
`npm install && npm test` runs 52 Worker/GitHub-script/migration checks (Node ≥ 22; uses `node:sqlite` as a D1 stand-in)
and 8 page checks (jsdom). No network access or Cloudflare account needed.

## Honest limits
- **The signing key is a Worker secret.** Code you deploy can read it, so a compromised Cloudflare account could sign a false registry. Mitigations: MFA, no other account members, Worker deploys only through the protected GitHub environment, and a narrowly scoped API token. The daily anchor also records the hash of every registry the Worker serves, so a rogue registry leaves a public trace. For hardware-grade protection, sign with AWS KMS, Azure Key Vault or Google Cloud KMS; only `signText()` changes.
- **Identity checks depend on you.** The tool enforces *that* an independent check was recorded, with its source page. It cannot judge whether that page is genuine.
- **Anchors protect history only after the first anchor.** Changes made before an entry is anchored (up to ~24 h) are not detected. Someone with admin rights on the GitHub repo could disable branch protection and rewrite anchors. Forks and clones of the public repo keep old copies.
- **Council list.** All Indian state councils, NMC/IMR/NMR/MCI, GMC (UK) and several others are mapped. Lookup links exist only for NMC and GMC. Add others only with URLs you have verified.
- **Privacy.** Names and registration numbers are published; emails and identity contacts never are. The rejection figures contain counts only. Check your obligations under India's DPDP Act or GDPR.
- **The page carries the trusted public key.** That is why the key is pinned in `anchors/public-key.jwk`, checked in CI, and its ID is published separately.
- Any edit to the calculation script (`app-script`) changes the build fingerprint and starts a new count. The `registry-config` and `registry-transparency-script` blocks are excluded from the fingerprint because they change no calculation.

## Local testing
`cp .dev.vars.example .dev.vars`, fill in a test key, `npx wrangler d1 execute reticulocyte-cds --local --file=schema.sql`,
`npx wrangler dev`. In dev only, the Turnstile token `DEV-TURNSTILE-PASS` passes, and the email code and identity link are
returned in API responses.
