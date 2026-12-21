// Generates the registry signing key pair (ECDSA P-256). Run once:  node scripts/gen-keys.mjs
import { webcrypto as c } from 'node:crypto';
const kp = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const priv = await c.subtle.exportKey('jwk', kp.privateKey);
const pub  = await c.subtle.exportKey('jwk', kp.publicKey);
const pubClean = { kty: pub.kty, crv: pub.crv, x: pub.x, y: pub.y };
const fp = Buffer.from(await c.subtle.digest('SHA-256', new TextEncoder().encode(pub.x + '.' + pub.y))).toString('hex');
console.log('\n=== PRIVATE KEY (secret). Paste when prompted by: npx wrangler secret put SIGNING_KEY_JWK ===');
console.log(JSON.stringify(priv));
console.log('\n=== PUBLIC KEY. Put in server/wrangler.toml PUBLIC_KEY_JWK and in calculator/src/signoff.html REGISTRY_CONFIG.publicKeyJwk ===');
console.log(JSON.stringify(pubClean));
console.log('\n=== KEY ID (first 12 hex of SHA-256(x.y)). Publish this somewhere separate from the site ===');
console.log(fp.slice(0, 12), '\n');
console.log('\n=== Commit the PUBLIC key as anchors/public-key.jwk (pins it for the GitHub checks) ===');
console.log('Do NOT commit or share the private key. Store a copy in a password manager.');
