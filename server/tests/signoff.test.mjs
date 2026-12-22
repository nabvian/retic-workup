// Sign-off workflow tests. Run from server/ after building the calculator (node ../calculator/build.mjs):  node tests/signoff.test.mjs
import { webcrypto as c, createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeDb } from './d1-shim.mjs';
import worker from '../src/index.js';

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra });
const sha = s => createHash('sha256').update(s).digest('hex');

// ---------- keys, environment, fetch routing
const kp = await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const PRIV = await c.subtle.exportKey('jwk', kp.privateKey);
const p0 = await c.subtle.exportKey('jwk', kp.publicKey);
const PUB = { kty: p0.kty, crv: p0.crv, x: p0.x, y: p0.y };
const ROOT = path.resolve('..');
const html = fs.readFileSync(path.join(ROOT, 'dist/index.html'), 'utf8');
const signoffHtml = fs.readFileSync(path.join(ROOT, 'dist/signoff.html'), 'utf8');
const oi = html.indexOf('<script id="engine-script">'), oj = html.indexOf('</script>', oi);
const HASH = sha(html.slice(oi + 27, oj).replace(/\r\n/g, '\n'));
const W = 'https://retic-workup.test.workers.dev';
const ANCHOR_URL = 'https://raw.githubusercontent.com/test/repo/main/anchors/audit-anchors.jsonl';
let anchorText = null;               // contents served at ANCHOR_URL (null = 404)
const emails = [];
const origLog = console.log;
console.log = (...a) => { const s = a.join(' '); if (s.startsWith('[dev email]')) emails.push(s); else origLog(...a); };

function makeEnv(db) {
  return { DB: db, ENVIRONMENT: 'dev', DEV_ADMIN_EMAIL: 'admin@test.local', IP_SALT: 'salt', SIGNING_KEY_JWK: JSON.stringify(PRIV), PUBLIC_KEY_JWK: JSON.stringify(PUB),
    CURRENT_BUILD_HASH: HASH, ALLOWED_ORIGINS: 'https://yourname.github.io', PUBLIC_API_URL: W, ANCHOR_URL,
    COUNCIL_LOOKUPS: '{"IN-NMC":"https://www.nmc.org.in/information-desk/indian-medical-register/"}' };
}
let ENV;
const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  const u = typeof input === 'string' ? input : input.url;
  if (u === ANCHOR_URL) return anchorText === null ? new Response('Not found', { status: 404 }) : new Response(anchorText);
  if (u.startsWith(W)) return worker.fetch(new Request(u, init), ENV);
  throw new Error('Unexpected network call in test: ' + u);
};
const call = async (method, p, body, headers = {}) => {
  const r = await worker.fetch(new Request(W + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)) }), ENV);
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { j = { html: text }; }
  return { status: r.status, j };
};
const post = (p, b, h) => call('POST', p, b, h), get = p => call('GET', p);
async function verifyEnv(env) {
  const key = await c.subtle.importKey('jwk', { ...PUB, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
  return c.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, key, Buffer.from(env.signature, 'base64'), new TextEncoder().encode(env.payload));
}
const registry = async () => { const r = await get('/api/registry'); return { env: r.j, p: JSON.parse(r.j.payload) }; };
const base = { name: 'Dr Asha Rao', degree: 'MD', council: 'NMC', regNo: 'ABC-12345', institution: 'City Hospital', country: 'India',
  email: 'asha@cityhospital.example', verdict: 'approve', comments: 'ok', consent: true, rulesetHash: HASH, toolVersion: '0.1.0', turnstileToken: 'DEV-TURNSTILE-PASS' };
async function submitAndConfirm(over) {
  const r = await post('/api/submit', { ...base, ...over });
  if (r.status !== 200) return { status: r.status, error: r.j.error };
  await post('/api/verify-email', { id: r.j.id, code: r.j.devCode });
  return { status: 200, id: r.j.id };
}

// =====================================================================================================
const fresh = makeDb('schema.sql'); ENV = makeEnv(fresh.D1);

// A. Baseline guards (unchanged behaviour)
let reg = await registry();
ok('A1 empty registry signed, has transparency + audit head', await verifyEnv(reg.env) && reg.p.reviews.length === 0 && reg.p.transparency && reg.p.auditHead);
ok('A2 reject: no bot token', (await post('/api/submit', { ...base, turnstileToken: '' })).status === 400);
ok('A3 reject: no consent', (await post('/api/submit', { ...base, consent: false })).status === 400);
ok('A4 reject: disallowed origin', (await post('/api/submit', base, { Origin: 'https://evil.example' })).status === 403);
ok('A5 reject: older build', (await post('/api/submit', { ...base, rulesetHash: '3c211804b2c6465034392bcf841933e798007beff6c9f25812a07d2182d9710c' })).status === 409);

// B. Council canonicalisation (issue 4)
let r = await post('/api/submit', { ...base, council: 'State Medical Council' });
ok('B1 ambiguous council name refused', r.status === 400 && /ambiguous/.test(r.j.error));
ok('B2 "GMC" refused when country is India (Gujarat/Goa ambiguity)', (await post('/api/submit', { ...base, council: 'GMC', email: 'x1@cityhospital.example' })).status === 400);
const s1 = await submitAndConfirm({});
ok('B3 "NMC" accepted', s1.status === 200);
r = await post('/api/submit', { ...base, council: 'National Medical Commission', regNo: 'abc 12345', email: 'other@cityhospital.example' });
ok('B4 "National Medical Commission" + "abc 12345" = duplicate of NMC ABC-12345', r.status === 409, r.j.error);
r = await post('/api/submit', { ...base, council: 'Medical Council of India', regNo: 'ABC12345', email: 'other2@cityhospital.example' });
ok('B5 "Medical Council of India" also maps to the same council', r.status === 409);
const s2 = await submitAndConfirm({ council: 'MMC', regNo: '2001/03/1234', email: 'k@medcollege.example', name: 'Dr K Shah' });
r = await post('/api/submit', { ...base, council: 'Maharashtra Medical Council', regNo: '2001-03-1234', email: 'k2@medcollege.example', name: 'Dr K Shah' });
ok('B6 "MMC" (India) and "Maharashtra Medical Council" are the same council', s2.status === 200 && r.status === 409);
let pend = await get('/api/admin/pending');
const it1 = pend.j.items.find(x => x.id === s1.id), it2 = pend.j.items.find(x => x.id === s2.id);
ok('B7 admin sees canonical codes', it1.council_code === 'IN-NMC' && it2.council_code === 'IN-MMC' && it1.council_recognised === 1, `${it1.council_code}, ${it2.council_code}`);
reg = await registry();
ok('B8 pending submissions counted publicly', reg.p.transparency.pendingReview.some(x => x.rulesetHash === HASH && x.count >= 2));

// C. Identity confirmation (issue 1)
r = await post('/api/admin/decision', { id: s1.id, decision: 'approve', note: 'Found on NMC IMR', confirmedOnRegister: true });
ok('C1 approval blocked until identity confirmed', r.status === 400 && /Identity/.test(r.j.error));
ok('C2 identity link refused to the submitter-typed address', (await post('/api/admin/identity/send', { id: s1.id, contactEmail: base.email, sourceUrl: 'https://cityhospital.example/staff' })).status === 400);
ok('C3 identity link refused to free webmail', (await post('/api/admin/identity/send', { id: s1.id, contactEmail: 'asha.rao@gmail.com', sourceUrl: 'https://cityhospital.example/staff' })).status === 400);
ok('C4 identity link needs an https source page', (await post('/api/admin/identity/send', { id: s1.id, contactEmail: 'a.rao@cityhospital.org', sourceUrl: 'cityhospital.org' })).status === 400);
emails.length = 0;
r = await post('/api/admin/identity/send', { id: s1.id, contactEmail: 'a.rao@cityhospital.org', sourceUrl: 'https://cityhospital.org/departments/haematology' });
const link = r.j.devLink, token = new URL(link).searchParams.get('t');
ok('C5 link emailed to the independent address only', r.status === 200 && emails.length === 1 && emails[0].includes('to=a.rao@cityhospital.org') && !emails[0].includes(base.email));
let g = await call('GET', '/api/identity?t=' + token);
ok('C6 link opens a confirmation page; GET changes nothing', g.status === 200 && g.j.html.includes('Did you submit this review?') && g.j.html.includes('Dr Asha Rao'));
ok('C7 cross-site POST to the link is refused', (await post('/api/identity', { t: token, action: 'confirm' }, { Origin: 'https://evil.example' })).status === 403);
g = await call('POST', '/api/identity', `t=${token}&action=confirm`, { 'Content-Type': 'application/x-www-form-urlencoded', Origin: W });
ok('C8 reviewer confirms via the form', g.status === 200 && g.j.html.includes('identity is confirmed'));
ok('C9 link is single-use', (await call('POST', '/api/identity', `t=${token}&action=confirm`, { 'Content-Type': 'application/x-www-form-urlencoded', Origin: W })).status === 410);
ok('C10 approval needs the register tick', (await post('/api/admin/decision', { id: s1.id, decision: 'approve', note: 'Found on NMC IMR', confirmedOnRegister: false })).status === 400);
ok('C11 approval succeeds after identity + register check', (await post('/api/admin/decision', { id: s1.id, decision: 'approve', note: 'Found on NMC IMR; name and year match', confirmedOnRegister: true })).status === 200);
reg = await registry();
const pub1 = reg.p.reviews[0];
ok('C12 published entry shows code + verification method; email not published', await verifyEnv(reg.env) && pub1.councilCode === 'IN-NMC' && pub1.verification === 'independent_email' && !reg.env.payload.includes('cityhospital.org') && !reg.env.payload.includes(base.email));
// Impersonation path
const s3 = await submitAndConfirm({ name: 'Dr Real Person', council: 'Karnataka Medical Council', regNo: 'KMC-777', email: 'impostor@protonmail.com' });
r = await post('/api/admin/identity/send', { id: s3.id, contactEmail: 'real.person@stjohns.example', sourceUrl: 'https://stjohns.example/faculty' });
const t3 = new URL(r.j.devLink).searchParams.get('t');
g = await call('POST', '/api/identity', `t=${t3}&action=deny`, { 'Content-Type': 'application/x-www-form-urlencoded', Origin: W });
reg = await registry();
ok('C13 "not me" rejects the submission as impersonation and counts it publicly', g.status === 200 && reg.p.transparency.rejected.some(x => x.reason === 'impersonation_reported' && x.count === 1));
// Attestation path + unrecognised council
const s4 = await submitAndConfirm({ name: 'Dr R Ivanov', council: 'Medical Council of Ruritania', regNo: 'RU-55', email: 'ivanov@ruhospital.example', country: 'Ruritania' });
ok('C14 attestation needs a description', (await post('/api/admin/identity/attest', { id: s4.id, method: 'phone_callback', sourceUrl: 'https://ruhospital.example/contact', note: 'called' })).status === 400);
ok('C15 attestation recorded (phone call-back)', (await post('/api/admin/identity/attest', { id: s4.id, method: 'phone_callback', sourceUrl: 'https://ruhospital.example/contact', note: 'Called switchboard, put through to Dr Ivanov, confirmed' })).status === 200);
r = await post('/api/admin/decision', { id: s4.id, decision: 'approve', note: 'Found on register', confirmedOnRegister: true });
ok('C16 unrecognised council cannot be approved without a code', r.status === 400 && /not recognised/.test(r.j.error));
ok('C17 approved once the admin sets a council code', (await post('/api/admin/decision', { id: s4.id, decision: 'approve', note: 'Found on register', confirmedOnRegister: true, councilCode: 'RU-MC' })).status === 200);

// D. Objections and rejection transparency (issue 2)
const s5 = await submitAndConfirm({ name: 'Dr O Critic', council: 'Tamil Nadu Medical Council', regNo: 'TN-1', email: 'critic@madrasmed.example', verdict: 'not_approved' });
ok('D1 objection cannot be rejected without a reason', (await post('/api/admin/decision', { id: s5.id, decision: 'reject', note: 'disagree' })).status === 400);
r = await post('/api/admin/decision', { id: s5.id, decision: 'reject', note: 'disagree', reasonCode: 'other' });
ok('D2 objection cannot be rejected as "other" (i.e. for disagreeing)', r.status === 400);
ok('D3 objection can be rejected for a stated eligibility reason', (await post('/api/admin/decision', { id: s5.id, decision: 'reject', note: 'not on TN register', reasonCode: 'registration_not_found' })).status === 200);
reg = await registry();
const rejObj = reg.p.transparency.rejected.filter(x => x.rulesetHash === HASH && x.verdict === 'not_approved');
ok('D4 signed registry shows the rejected objection by reason', await verifyEnv(reg.env) && rejObj.length === 1 && rejObj[0].reason === 'registration_not_found');
ok('D5 tampered registry fails signature', !(await verifyEnv({ ...reg.env, payload: reg.env.payload.replace('"registration_not_found"', '"spam_or_abuse"') })));

// E. Revocation (unchanged)
ok('E1 revoke accepted', (await post('/api/admin/revoke', { id: s4.id, reason: 'Registration lapsed (test)' })).status === 200);
reg = await registry();
ok('E2 revoked entry removed, count published', reg.p.reviews.length === 1 && reg.p.revokedCount === 1);

// F. Audit log protection (issue 3)
let threw = 0;
try { fresh.raw.exec("UPDATE audit_log SET detail='x' WHERE id=1"); } catch { threw++; }
try { fresh.raw.exec('DELETE FROM audit_log WHERE id=1'); } catch { threw++; }
ok('F1 database refuses UPDATE and DELETE on audit_log', threw === 2);
let a = await get('/api/admin/audit');
ok('F2 hash chain intact; anchors not yet published', a.j.chain.ok && a.j.anchors.configured && a.j.anchors.checked === 0, `rows=${a.j.chain.rows}`);
let head = await get('/api/audit-head?ids=1,2,3');
const hp = JSON.parse(head.j.payload);
ok('F3 public audit head is signed by the registry key', await verifyEnv(head.j) && hp.auditId === a.j.chain.rows && hp.hashes['1'] && hp.registrySeq > 0);

// F4–F9: the GitHub anchor script itself (run in-process against the Worker)
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'anchor-'));
fs.mkdirSync(path.join(tmp, 'anchors')); fs.mkdirSync(path.join(tmp, 'scripts'));
fs.writeFileSync(path.join(tmp, 'anchors/public-key.jwk'), JSON.stringify(PUB));
for (const f of ['lib.mjs', 'anchor-audit.mjs']) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(tmp, 'scripts', f));
const cwd = process.cwd();
let runN = 0;
async function runAnchor() {
  const realExit = process.exit; let code = 0; const logs = [];
  const savedLog = console.log; console.log = (...x) => logs.push(x.join(' '));
  process.exit = c2 => { throw Object.assign(new Error('exit'), { exitCode: c2 }); };
  process.exitCode = undefined; process.env.API_BASE = W; process.chdir(tmp);
  try { await import(path.join(tmp, 'scripts/anchor-audit.mjs') + '?run=' + (++runN)); }
  catch (e) { if (e.exitCode === undefined) throw e; code = e.exitCode; }
  finally { process.chdir(cwd); process.exit = realExit; console.log = savedLog; code = code || process.exitCode || 0; process.exitCode = undefined; }
  return { code, logs, file: fs.existsSync(path.join(tmp, 'anchors/audit-anchors.jsonl')) ? fs.readFileSync(path.join(tmp, 'anchors/audit-anchors.jsonl'), 'utf8') : '' };
}
let run = await runAnchor();
ok('F4 anchor run 1 passes and writes the first anchor', run.code === 0 && run.file.split('\n').filter(Boolean).length === 1, run.logs.find(l => l.includes('error')) || '');
const s6 = await submitAndConfirm({ name: 'Dr New Person', council: 'Delhi Medical Council', regNo: 'DMC-9', email: 'np@aiims.example' });
run = await runAnchor();
ok('F5 anchor run 2 (after new activity) passes and appends', run.code === 0 && run.file.split('\n').filter(Boolean).length === 2);
anchorText = run.file;
a = await get('/api/admin/audit');
ok('F6 admin page: database matches GitHub anchors', a.j.anchors.ok && a.j.anchors.checked === 2);
// Full rewrite by someone with database access: drop triggers, change an old entry, recompute the WHOLE chain.
fresh.raw.exec('DROP TRIGGER audit_log_no_update; DROP TRIGGER audit_log_no_delete;');
const rows = fresh.raw.prepare('SELECT * FROM audit_log ORDER BY id').all();
let prev = '0'.repeat(64);
for (const row of rows) {
  const detail = row.action === 'rejected' && row.detail.includes('registration_not_found') ? row.detail.replace('registration_not_found', 'spam_or_abuse') : row.detail;
  const hh = sha(prev + JSON.stringify({ ts: row.ts, actor: row.actor, action: row.action, submissionId: row.submission_id ?? null, detail }));
  fresh.raw.prepare('UPDATE audit_log SET detail=?, prev_hash=?, hash=? WHERE id=?').run(detail, prev, hh, row.id); prev = hh;
}
a = await get('/api/admin/audit');
ok('F7 rewritten chain still looks internally intact (why anchoring is needed)', a.j.chain.ok === true);
ok('F8 admin page flags the mismatch with GitHub anchors', a.j.anchors.ok === false && a.j.anchors.mismatches.length > 0, JSON.stringify(a.j.anchors.mismatches[0]));
const before = run.file;
run = await runAnchor();
ok('F9 daily anchor job FAILS on the rewrite and adds no anchor', run.code === 1 && run.logs.some(l => l.includes('changed or disappeared')) && run.file === before);

// G. Release checks (issue 5 mitigations, GitHub side)
function releaseCheck(mutate) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'rel-'));
  for (const sub of ['dist', 'scripts', 'anchors', 'server']) fs.mkdirSync(path.join(d, sub));
  for (const f of ['lib.mjs', 'check-release.mjs']) fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(d, 'scripts', f));
  let page = html;
  let signoff = signoffHtml.replace(/publicKeyJwk: (null|\{[^}]*\})/, () => 'publicKeyJwk: ' + JSON.stringify(PUB));
  let toml = fs.readFileSync('wrangler.toml', 'utf8').replace('CURRENT_BUILD_HASH = ""', `CURRENT_BUILD_HASH = "${HASH}"`).replace(/^PUBLIC_KEY_JWK = (""|'[^']*')/m, () => `PUBLIC_KEY_JWK = '${JSON.stringify(PUB)}'`);
  const files = { page, signoff, toml, buildHash: HASH + '\n', pinned: JSON.stringify(PUB), extra: null };
  mutate(files);
  fs.writeFileSync(path.join(d, 'dist/index.html'), files.page);
  fs.writeFileSync(path.join(d, 'dist/signoff.html'), files.signoff);
  fs.writeFileSync(path.join(d, 'dist/BUILD_HASH'), files.buildHash);
  fs.writeFileSync(path.join(d, 'server/wrangler.toml'), files.toml);
  fs.writeFileSync(path.join(d, 'anchors/public-key.jwk'), files.pinned);
  if (files.extra) fs.writeFileSync(path.join(d, files.extra[0]), files.extra[1]);
  const p = spawnSync(process.execPath, ['scripts/check-release.mjs'], { cwd: d, encoding: 'utf8' });
  return { code: p.status, out: p.stdout + p.stderr };
}
let rc = releaseCheck(() => {});
ok('G1 release check passes when key and fingerprint agree', rc.code === 0, (rc.out.match(/Build fingerprint.*?: (\w{12})/) || [])[1]);
rc = releaseCheck(f => { f.toml = f.toml.replace(HASH, '3c211804b2c6465034392bcf841933e798007beff6c9f25812a07d2182d9710c'); });
ok('G2 fails when CURRENT_BUILD_HASH does not match the page', rc.code === 1 && rc.out.includes('does not match this page'));
const other = await c.subtle.exportKey('jwk', (await c.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])).publicKey);
rc = releaseCheck(f => { f.signoff = f.signoff.replace(JSON.stringify(PUB), JSON.stringify({ kty: other.kty, crv: other.crv, x: other.x, y: other.y })); });
ok('G3 fails when the page carries a different public key (key swap)', rc.code === 1 && rc.out.includes('differs from pinned key'));
rc = releaseCheck(f => { f.extra = ['anchors/oops.json', JSON.stringify(PRIV)]; });
ok('G4 fails when a private key is committed', rc.code === 1 && rc.out.includes('Private key material'));

// H. Migration from the original schema
const legacy = makeDb('tests/fixtures/schema.v1.sql');
legacy.raw.exec(`INSERT INTO submissions (id, created_at, name, degree, council, reg_no, reg_norm, institution, country, email, email_hash, email_domain, verdict, comments, ruleset_hash, tool_version, ip_hash, status, reviewed_by, reviewed_at)
  VALUES ('old1','2026-11-01T00:00:00Z','Dr Old','MD','NMC','OLD-1','OLD1','Old Hospital','India','old@oldhospital.example','h','oldhospital.example','approve','',
  '${HASH}','0.1.0','ip','approved','admin@test.local','2026-11-02T00:00:00Z')`);
legacy.raw.exec(fs.readFileSync('migrations/0002_signoff_controls.sql', 'utf8'));
ENV = makeEnv(legacy.D1);
reg = await registry();
ok('H1 migrated database: existing approval stays published, marked legacy', await verifyEnv(reg.env) && reg.p.reviews.length === 1 && reg.p.reviews[0].verification === 'legacy');
const m1 = await submitAndConfirm({ council: 'National Medical Commission', regNo: 'NEW-1', email: 'new@cityhospital.example' });
threw = 0; try { legacy.raw.exec('DELETE FROM audit_log'); } catch { threw = 1; }
ok('H2 migrated database accepts new submissions and protects the audit log', m1.status === 200 && threw === 1);

// ---------------------------------------------------------------------------------------------------
console.log = origLog; globalThis.fetch = realFetch;
for (const x of results) console.log(`${x.pass ? 'PASS' : 'FAIL'}  ${x.name}${x.extra ? '  [' + x.extra + ']' : ''}`);
const n = results.filter(x => x.pass).length;
console.log(`${n}/${results.length} passed`);
process.exit(n === results.length ? 0 : 1);
