// Feedback API tests. Run from server/ after building the calculator:  node tests/feedback.test.mjs
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { makeDb } from './d1-shim.mjs';
import worker from '../src/index.js';

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra });
const ROOT = path.resolve('..');
const HASH = fs.readFileSync(path.join(ROOT, 'dist/BUILD_HASH'), 'utf8').trim();
const W = 'https://retic-workup.test.workers.dev';
const ORIGIN = 'https://yourname.github.io';
const db = makeDb('schema.sql');
const ENV = { DB: db.D1, ENVIRONMENT: 'dev', DEV_ADMIN_EMAIL: 'admin@test.local', IP_SALT: 'salt', CURRENT_BUILD_HASH: HASH, ALLOWED_ORIGINS: ORIGIN };
globalThis.fetch = async u => { throw new Error('Unexpected network call in test: ' + u); };
let ipN = 0;
const call = async (method, p, body, headers = {}) => {
  const r = await worker.fetch(new Request(W + p, { method, headers: { 'Content-Type': 'application/json', Origin: ORIGIN, 'CF-Connecting-IP': headers.ip || '203.0.113.' + (++ipN % 200), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body) }), ENV);
  const text = await r.text(); let j = {}; try { j = JSON.parse(text); } catch { j = { text }; }
  return { status: r.status, j, headers: r.headers };
};
const base = () => ({
  schema: 'retic-feedback/1', clientSubmittedAt: new Date().toISOString(),
  engine: { appVersion: '1.0.0', engineVersion: '1.0.0', thresholdsVersion: '1.0.0', buildHash: HASH },
  case: { group: 'female', units: 'conventional', values: { hb: 8.8, hct: 26, mcv: 72, retic: 2.2, rbc: 4.1, rethe: 20.5, irf: 10.5 },
    labRanges: { hb: [12.0, 15.5], mcv: [80, 100], rethe: [null, null] }, options: { anemiaDefinition: 'lab', crcMode: 'standard45' }, analyzer: 'Sysmex XN-1000' },
  result: { patternId: 'nonregen_iron_restricted', severity: 'moderate' },
  verdict: { agree: false, suggestedPatternId: 'nonregen_thal_suspect', finalDiagnosis: 'Beta thal trait, HbA2 5.1%', confirmedBy: 'hplc', comment: 'Mentzer borderline' },
  reviewer: { role: 'pathologist', country: 'India', contactEmail: 'dr@example.org' },
  consent: { noIdentifiers: true, termsAccepted: true, termsVersion: '2026-12-20' },
  turnstileToken: 'DEV-TURNSTILE-PASS'
});
const mod = f => { const b = base(); f(b); return b; };

let r = await call('POST', '/api/feedback', base());
ok('valid feedback accepted', r.status === 200 && r.j.ok && /^[0-9a-f]{32}$/.test(r.j.id), JSON.stringify(r.j));
ok('server re-calculation agrees with client and build is current', r.j.serverAgrees === true && r.j.currentBuild === true);
const firstId = r.j.id;
const row = db.raw.prepare('SELECT * FROM feedback WHERE id=?').get(firstId);
ok('stored: values, lab ranges, server pattern, verdict, terms version', JSON.parse(row.values_json).hb === 8.8 && JSON.parse(row.lab_ranges_json).hb[0] === 12 &&
  row.server_pattern_id === 'nonregen_iron_restricted' && row.agree === 0 && row.suggested_pattern_id === 'nonregen_thal_suspect' && row.terms_version === '2026-12-20');
ok('stored: IP only as salted hash', row.ip_hash && row.ip_hash.length === 64 && !JSON.stringify(row).includes('203.0.113'));
ok('CORS header for the calculator origin', r.headers.get('Access-Control-Allow-Origin') === ORIGIN);

r = await call('POST', '/api/feedback', mod(b => { b.result.patternId = 'regenerative_rpi'; }));
ok('altered client result is stored, but server label differs and is flagged', r.status === 200 && r.j.serverAgrees === false);
r = await call('POST', '/api/feedback', mod(b => { b.engine.buildHash = 'f'.repeat(64); }));
ok('older build accepted and marked not current', r.status === 200 && r.j.currentBuild === false);

r = await call('POST', '/api/feedback', mod(b => { b.consent.termsAccepted = false; }));
ok('reject: terms not accepted', r.status === 400);
r = await call('POST', '/api/feedback', mod(b => { delete b.turnstileToken; }));
ok('reject: no bot check', r.status === 400 && r.j.error.includes('Bot check'));
r = await call('POST', '/api/feedback', mod(b => { b.verdict.comment = 'Pt UHID 445566, seen 12/11/2026'; }));
ok('reject: identifier in comment (server-side check)', r.status === 422 && r.j.error.includes('identifier'), r.j.error);
r = await call('POST', '/api/feedback', mod(b => { b.verdict.finalDiagnosis = 'IDA, call 98765 43210'; }));
ok('reject: phone number in diagnosis', r.status === 422);
r = await call('POST', '/api/feedback', mod(b => { b.case.values.name = 1; }));
ok('reject: unknown value field', r.status === 400);
r = await call('POST', '/api/feedback', mod(b => { b.case.values.hb = 60; }));
ok('reject: implausible Hb', r.status === 400);
r = await call('POST', '/api/feedback', mod(b => { b.case.labRanges.mcv = [100, 80]; }));
ok('reject: inverted lab range', r.status === 400);
r = await call('POST', '/api/feedback', mod(b => { b.case.group = 'infant'; }));
ok('reject: unsupported group', r.status === 400);
r = await call('POST', '/api/feedback', mod(b => { delete b.case.values.retic; }));
ok('reject: missing core value', r.status === 400);
r = await call('POST', '/api/feedback', mod(b => { b.verdict.agree = 'yes'; }));
ok('reject: verdict not boolean', r.status === 400);
r = await call('POST', '/api/feedback', base(), { Origin: 'https://evil.example' });
ok('reject: disallowed origin', r.status === 403);

let limited = 0;
for (let i = 0; i < 31; i++) { const x = await call('POST', '/api/feedback', base(), { ip: '198.51.100.7' }); if (x.status === 429) limited++; }
ok('rate limit: 31st message in an hour from one network refused', limited === 1, String(limited));

r = await call('GET', '/api/feedback/summary');
const cur = r.j.currentBuild.find(x => x.pattern === 'nonregen_iron_restricted');
ok('public summary: aggregate counts only', r.status === 200 && cur && cur.total >= 30 && !JSON.stringify(r.j).includes('HbA2') && !JSON.stringify(r.j).includes('example.org'), JSON.stringify(r.j).slice(0, 120));

r = await worker.fetch(new Request(W + '/api/admin/feedback/export?format=jsonl'), ENV);
const lines = (await r.text()).trim().split('\n').map(l => JSON.parse(l));
ok('admin JSONL export: one record per feedback, export schema, labels', r.status === 200 && lines.length >= 32 && lines[0].schema === 'retic-feedback-export/1' &&
  lines[0].label.suggestedPatternId === 'nonregen_thal_suspect' && lines[0].tool.serverPatternId === 'nonregen_iron_restricted' && lines[0].case.labRanges.hb[0] === 12, String(lines.length));
ok('admin export leaves out contact email unless asked', !lines.some(l => 'contactEmail' in l.reviewer));
r = await worker.fetch(new Request(W + '/api/admin/feedback/export?format=csv&includeContact=1'), ENV);
const csv = await r.text();
ok('admin CSV export with contact column', r.headers.get('Content-Type').startsWith('text/csv') && csv.split('\r\n')[0].includes('contactEmail') && csv.includes('dr@example.org'));
const audits = db.raw.prepare("SELECT action, detail FROM audit_log WHERE action='feedback_export'").all();
ok('every export is written to the audit log', audits.length === 2 && JSON.parse(audits[1].detail).includeContact === true);

const del = async b => { const x = await worker.fetch(new Request(W + '/api/admin/feedback/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }), ENV); return { status: x.status, j: await x.json() }; };
r = await del({ id: firstId });
ok('delete needs a reason', r.status === 400);
r = await del({ id: firstId, reason: 'sender asked' });
const gone = db.raw.prepare('SELECT * FROM feedback WHERE id=?').get(firstId);
ok('delete wipes content and email, keeps an audit entry', r.status === 200 && gone.status === 'deleted' && gone.values_json === '{}' && gone.contact_email === null && gone.comment === null &&
  db.raw.prepare("SELECT COUNT(*) AS c FROM audit_log WHERE action='feedback_delete'").get().c === 1);
r = await worker.fetch(new Request(W + '/api/admin/feedback/export?format=jsonl'), ENV);
ok('deleted feedback is not exported', !(await r.text()).includes(firstId));

db.raw.exec(`UPDATE feedback SET received_at='2026-01-01T00:00:00.000Z' WHERE id IN (SELECT id FROM feedback WHERE status='received' LIMIT 3)`);
const pending = []; await worker.scheduled({}, ENV, { waitUntil: p => pending.push(Promise.resolve(p).catch(() => null)) }); await Promise.all(pending);
await new Promise(res => setTimeout(res, 50));
ok('daily job clears IP hashes older than 30 days', db.raw.prepare("SELECT COUNT(*) AS c FROM feedback WHERE received_at<'2026-02-01' AND ip_hash IS NOT NULL").get().c === 0);

{
  const noAdmin = { ...ENV, ENVIRONMENT: 'production', DEV_ADMIN_EMAIL: undefined };
  const x = await worker.fetch(new Request(W + '/api/admin/feedback/export?format=jsonl'), noAdmin);
  ok('export refused without a Cloudflare Access login', x.status === 401);
}
{
  const b = base(); b.case.input = { method: 'image', extractorVersion: '1.0.0', extracted: ['hb', 'hct', 'mcv', 'retic', 'plt'], corrected: ['retic'], added: [], reportUnits: { plt: 'lakh/uL', hb: '<script>' }, consistencyWarnings: 1, lowConfidence: ['retic'], fileName: 'Ramesh.pdf' };
  const x = await call('POST', '/api/feedback', b);
  const row = db.raw.prepare('SELECT input_json FROM feedback WHERE id=?').get(x.j.id);
  const inp = JSON.parse(row.input_json);
  ok('input metadata stored: method, extracted, corrected, units; unknown fields and bad unit text dropped', x.status === 200 && inp.method === 'image' && inp.corrected.join() === 'retic' &&
    inp.reportUnits.plt === 'lakh/uL' && !('hb' in inp.reportUnits) && !JSON.stringify(inp).includes('Ramesh'), row.input_json);
  const ex = await worker.fetch(new Request(W + '/api/admin/feedback/export?format=csv'), ENV);
  ok('CSV export carries input method and corrected values', (await ex.text()).includes('image,hb hct mcv retic plt,retic'));
}
results.forEach(x => console.log(`${x.pass ? 'PASS' : 'FAIL'}  ${x.name}${x.extra && !x.pass ? '  [' + x.extra + ']' : ''}`));
const n = results.filter(x => x.pass).length;
console.log(`${n}/${results.length} passed`);
process.exit(n === results.length ? 0 : 1);
