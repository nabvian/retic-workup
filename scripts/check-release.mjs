// Release check, run by GitHub Actions before every Pages or Worker deploy (and on pull requests), after
// `node calculator/build.mjs`. Run from the repository root:  node scripts/check-release.mjs [--deploy]
// Fails if: the build fingerprint in dist/ is inconsistent; CURRENT_BUILD_HASH in server/wrangler.toml does not match it;
// the sign-off page's pinned public key differs from anchors/public-key.jwk or wrangler.toml; a private key is committed;
// or (with --deploy) placeholder contact details are still in the published terms and privacy notice.
import fs from 'node:fs';
import { read, PATHS, buildFingerprint, pageKey, keyIdOf, tomlVar } from './lib.mjs';
const deploy = process.argv.includes('--deploy');
const errors = [], warnings = [];
const fp = buildFingerprint(read(PATHS.page));
const recorded = fs.existsSync(PATHS.buildHash) ? read(PATHS.buildHash).trim() : '';
const signoff = read(PATHS.signoff);
const toml = read(PATHS.toml);
console.log(`Build fingerprint (engine-script SHA-256): ${fp}`);
if (recorded !== fp) errors.push(`dist/BUILD_HASH (${recorded.slice(0, 12) || 'missing'}) differs from dist/index.html (${fp.slice(0, 12)}). Rebuild with node calculator/build.mjs.`);
if (!signoff.includes(`'${fp}'`)) errors.push('dist/signoff.html was built for a different fingerprint. Rebuild with node calculator/build.mjs.');

const pinned = fs.existsSync(PATHS.pinned) ? JSON.parse(read(PATHS.pinned)) : null;
const inPage = pageKey(signoff);
const tomlKeyStr = tomlVar(toml, 'PUBLIC_KEY_JWK');
const inToml = tomlKeyStr ? JSON.parse(tomlKeyStr) : null;
if (!pinned) warnings.push(`${PATHS.pinned} not committed yet: the public key is not pinned.`);
if (!inPage) warnings.push('publicKeyJwk is null in signoff.html: the sign-off page will count no sign-offs.');
if (pinned && inPage && keyIdOf(pinned) !== keyIdOf(inPage)) errors.push(`Public key in signoff.html (${keyIdOf(inPage)}) differs from pinned key (${keyIdOf(pinned)}).`);
if (pinned && inToml && keyIdOf(pinned) !== keyIdOf(inToml)) errors.push(`PUBLIC_KEY_JWK in server/wrangler.toml (${keyIdOf(inToml)}) differs from pinned key (${keyIdOf(pinned)}).`);
if (pinned) console.log(`Pinned signing key id: ${keyIdOf(pinned)}`);

const want = (tomlVar(toml, 'CURRENT_BUILD_HASH') || '').toLowerCase();
if (!want) warnings.push('CURRENT_BUILD_HASH is empty in server/wrangler.toml: reviews of any build are accepted and no feedback is marked as current.');
else if (want !== fp) errors.push(`CURRENT_BUILD_HASH (${want.slice(0, 12)}…) does not match this page (${fp.slice(0, 12)}…). Update server/wrangler.toml, or the API will reject every review of this page.`);

// Placeholder contact details must be replaced before anything is published
for (const f of ['dist/FEEDBACK_TERMS.html', 'dist/PRIVACY.html']) {
  if (fs.existsSync(f) && /YOUR-DOMAIN/.test(read(f))) (deploy ? errors : warnings).push(`${f} still contains the placeholder privacy@YOUR-DOMAIN. Put your real contact address in FEEDBACK_TERMS.md and PRIVACY.md.`);
}

// A committed private key (JWK with a "d" member) is a hard failure
const walk = d => fs.readdirSync(d, { withFileTypes: true }).flatMap(e => ['node_modules', '.git', '.wrangler'].includes(e.name) ? [] : e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
for (const f of walk('.')) {
  if (!/\.(html|js|mjs|cjs|json|jwk|toml|txt|md|yml|yaml)$/.test(f) && !f.endsWith('.dev.vars')) continue;
  const s = read(f);
  if (/"kty"\s*:\s*"EC"[^}]*"d"\s*:\s*"[A-Za-z0-9_-]{20,}"/.test(s) || /"d"\s*:\s*"[A-Za-z0-9_-]{40,}"[^}]*"kty"\s*:\s*"EC"/.test(s)) errors.push(`Private key material found in ${f}. Remove it and rotate the key.`);
}
warnings.forEach(w => console.log(`::warning::${w}`));
errors.forEach(e => console.log(`::error::${e}`));
if (errors.length) process.exit(1);
console.log('Release check passed.');
