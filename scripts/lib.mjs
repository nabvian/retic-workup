// Shared helpers for the GitHub-side checks (no dependencies). Run from the repository root.
import { webcrypto as c, createHash } from 'node:crypto';
import fs from 'node:fs';
export const sha256hex = s => createHash('sha256').update(s).digest('hex');
export const keyIdOf = jwk => sha256hex(`${jwk.x}.${jwk.y}`).slice(0, 12);
export const PATHS = { page: 'dist/index.html', signoff: 'dist/signoff.html', buildHash: 'dist/BUILD_HASH', toml: 'server/wrangler.toml', pinned: 'anchors/public-key.jwk' };
export function read(path) { return fs.readFileSync(path, 'utf8'); }
// Fingerprint = SHA-256 of the calculator's <script id="engine-script"> text (thresholds + engine).
export function buildFingerprint(html) {
  const open = '<script id="engine-script">';
  const i = html.indexOf(open); const j = html.indexOf('</script>', i);
  if (i < 0 || j < 0) throw new Error('engine-script block not found in dist/index.html (run: node calculator/build.mjs)');
  return sha256hex(html.slice(i + open.length, j).replace(/\r\n/g, '\n'));
}
export function pageKey(html) {
  const m = html.match(/publicKeyJwk:\s*(null|\{[^}]*\})/);
  if (!m) throw new Error('publicKeyJwk not found in signoff.html');
  if (m[1] === 'null') return null;
  return JSON.parse(m[1].replace(/([{,]\s*)([A-Za-z_]+)\s*:/g, '$1"$2":').replace(/'/g, '"'));
}
export function tomlVar(toml, name) {
  const m = toml.match(new RegExp(`^${name}\\s*=\\s*(?:'([^']*)'|"((?:[^"\\\\]|\\\\.)*)")`, 'm'));
  return m ? (m[1] ?? m[2].replace(/\\"/g, '"')) : null;
}
export async function verifySig(jwk, payload, sigB64) {
  const key = await c.subtle.importKey('jwk', { kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return c.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(sigB64, 'base64'), new TextEncoder().encode(payload));
}
