// Daily audit anchor, run by GitHub Actions. Appends the Worker's signed audit head to anchors/audit-anchors.jsonl
// (the commit history is the public, timestamped record) and FAILS if any earlier anchored entry has changed,
// the log or registry moved backwards, or a signature does not match the pinned key.
import fs from 'node:fs';
import { verifySig, keyIdOf, sha256hex } from './lib.mjs';
const API = (process.env.API_BASE || '').replace(/\/$/, '');
if (!API) { console.log('::error::Set the API_BASE repository variable to your Worker address.'); process.exit(1); }
const FILE = 'anchors/audit-anchors.jsonl';
const pinned = JSON.parse(fs.readFileSync('anchors/public-key.jwk', 'utf8'));
const prev = fs.existsSync(FILE) ? fs.readFileSync(FILE, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)) : [];
const fail = msg => { console.log(`::error::${msg}`); process.exitCode = 1; };

const ids = [...new Set(prev.map(a => a.auditId).filter(n => n > 0))].slice(-500);
const head = await (await fetch(`${API}/api/audit-head?ids=${ids.join(',')}`)).json();
if (!(await verifySig(pinned, head.payload, head.signature))) { fail('Audit head signature does not match the pinned public key.'); process.exit(1); }
const h = JSON.parse(head.payload);
if (h.keyId !== keyIdOf(pinned)) fail(`Worker reports key ${h.keyId}, pinned key is ${keyIdOf(pinned)}.`);

const reg = await (await fetch(`${API}/api/registry`)).json();
if (!(await verifySig(pinned, reg.payload, reg.signature))) fail('Registry signature does not match the pinned public key.');
const regData = JSON.parse(reg.payload);

for (const a of prev) {
  if (a.auditId > 0 && h.hashes[a.auditId] !== a.auditHash) fail(`Audit entry #${a.auditId} changed or disappeared since it was anchored on ${a.anchoredAt}.`);
}
const last = prev[prev.length - 1];
if (last && h.auditId < last.auditId) fail(`Audit log went backwards: head #${h.auditId}, previously anchored #${last.auditId}.`);
if (last && regData.seq < last.registrySeq) fail(`Registry sequence went backwards: ${regData.seq} < ${last.registrySeq} (rollback).`);
if (process.exitCode) process.exit(1);

const line = { anchoredAt: new Date().toISOString(), auditId: h.auditId, auditHash: h.auditHash, registrySeq: regData.seq,
  registryPayloadSha256: sha256hex(reg.payload), approvedListed: regData.reviews.length, revokedCount: regData.revokedCount, keyId: h.keyId };
fs.mkdirSync('anchors', { recursive: true });
fs.appendFileSync(FILE, JSON.stringify(line) + '\n');
console.log('Anchored:', JSON.stringify(line));
