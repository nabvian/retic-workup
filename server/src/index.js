// Reticulocyte & Anemia Workup — sign-off registry and feedback API (Cloudflare Worker + D1)
// Public:  POST /api/submit, /api/verify-email, /api/resend-code   GET /api/registry, /api/audit-head
//          GET/POST /api/identity   (independent identity-confirmation link sent by the admin)
//          POST /api/feedback (opt-in clinician feedback)   GET /api/feedback/summary (aggregate counts only)
// Admin :  /api/admin/*, /api/admin/feedback*   (Cloudflare Access login + JWT re-checked here)
// Internal schema ids ('reticulocyte-cds-registry/2', 'reticulocyte-cds-signoff/1') keep their v0.1 names for compatibility.

import { feedbackRoutes } from './feedback.js';

const enc = new TextEncoder();
const FREE_EMAIL = new Set(['gmail.com','googlemail.com','yahoo.com','yahoo.in','yahoo.co.in','outlook.com','hotmail.com','live.com','msn.com','icloud.com','me.com','proton.me','protonmail.com','rediffmail.com','aol.com','zoho.com','yandex.com','gmx.com','mail.com']);
const VERDICTS = ['approve', 'approve_with_comments', 'not_approved'];
const REGISTRY_VALID_DAYS = 7;
const IDENTITY_TOKEN_DAYS = 7;
// Rejection reasons are published in aggregate. An objection ("not_approved") may not be rejected as 'other'.
const REJECT_REASONS = ['registration_not_found', 'identity_not_confirmed', 'not_a_registered_physician', 'duplicate', 'spam_or_abuse', 'impersonation_reported', 'withdrawn_by_reviewer', 'other'];
const OBJECTION_REJECT_REASONS = REJECT_REASONS.filter(r => r !== 'other');

// ------------------------------------------------------------------ council canonicalisation
// One code per licensing body, so "NMC" and "National Medical Commission" are the same council.
const norm = s => String(s || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').trim();
const IN_STATES = {
  'IN-APMC': ['andhra pradesh'], 'IN-AMC': ['assam'], 'IN-ARMC': ['arunachal pradesh'], 'IN-BCMR': ['bihar'], 'IN-CGMC': ['chhattisgarh'],
  'IN-DMC': ['delhi'], 'IN-GOAMC': ['goa'], 'IN-GUJMC': ['gujarat'], 'IN-HMC': ['haryana'], 'IN-HPMC': ['himachal pradesh'],
  'IN-JKMC': ['jammu and kashmir', 'jammu kashmir'], 'IN-JHMC': ['jharkhand'], 'IN-KMC': ['karnataka'],
  'IN-TCMC': ['kerala', 'travancore cochin', 'travancore cochin council for modern medicine'],
  'IN-MPMC': ['madhya pradesh'], 'IN-MMC': ['maharashtra'], 'IN-MNMC': ['manipur'], 'IN-MGMC': ['meghalaya'], 'IN-MZMC': ['mizoram'],
  'IN-NLMC': ['nagaland'], 'IN-OCMR': ['odisha', 'orissa'], 'IN-PMC': ['punjab'], 'IN-RMC': ['rajasthan'], 'IN-SKMC': ['sikkim'],
  'IN-TNMC': ['tamil nadu', 'tamilnadu'], 'IN-TSMC': ['telangana'], 'IN-TRMC': ['tripura'], 'IN-UPMC': ['uttar pradesh'],
  'IN-UKMC': ['uttarakhand', 'uttaranchal'], 'IN-WBMC': ['west bengal']
};
const COUNCIL_ALIASES = (() => {
  const m = new Map();
  const add = (code, names) => names.forEach(n => m.set(norm(n), code));
  add('IN-NMC', ['nmc', 'national medical commission', 'national medical commission india', 'national medical register', 'nmr',
    'indian medical register', 'imr', 'mci', 'medical council of india', 'nmc india', 'nmc imr', 'nmc nmr']);
  add('UK-GMC', ['general medical council', 'general medical council uk', 'gmc uk', 'uk gmc', 'gmc united kingdom']);
  add('IE-MC', ['medical council of ireland', 'irish medical council']);
  add('AU-AHPRA', ['ahpra', 'australian health practitioner regulation agency', 'medical board of australia']);
  add('NZ-MCNZ', ['medical council of new zealand', 'mcnz']);
  add('PK-PMDC', ['pakistan medical and dental council', 'pmdc', 'pakistan medical commission']);
  add('BD-BMDC', ['bangladesh medical and dental council', 'bmdc']);
  add('LK-SLMC', ['sri lanka medical council', 'slmc']);
  add('NP-NMC', ['nepal medical council']);
  for (const [code, states] of Object.entries(IN_STATES)) {
    states.forEach(st => add(code, [`${st} medical council`, `${st} state medical council`, `${st} council of medical registration`,
      `${st} medical council india`, `medical council of ${st}`, st]));
  }
  return m;
})();
// Abbreviations that are only safe to resolve when the country is India
const IN_ABBREV = { mmc: 'IN-MMC', kmc: 'IN-KMC', tnmc: 'IN-TNMC', dmc: 'IN-DMC', wbmc: 'IN-WBMC', upmc: 'IN-UPMC', apmc: 'IN-APMC', tsmc: 'IN-TSMC',
  tcmc: 'IN-TCMC', mpmc: 'IN-MPMC', rmc: 'IN-RMC', hmc: 'IN-HMC', hpmc: 'IN-HPMC', ocmr: 'IN-OCMR', bcmr: 'IN-BCMR', cgmc: 'IN-CGMC', ukmc: 'IN-UKMC', jkmc: 'IN-JKMC' };
const AMBIGUOUS_ANY = new Set(['medical council', 'state medical council', 'smc', 'council', 'board', 'medical board']);
const AMBIGUOUS_IN = new Set(['gmc', 'pmc']); // Gujarat/Goa, Punjab/other in India
const CODE_RE = /^[A-Z]{2}-[A-Z0-9]{2,12}$/;
const isIndia = c => ['india', 'in', 'bharat', 'ind'].includes(norm(c));

function canonicalCouncil(council, country) {
  const n = norm(council);
  const india = isIndia(country);
  if (!n || AMBIGUOUS_ANY.has(n) || (india && AMBIGUOUS_IN.has(n))) return { ambiguous: true };
  if (COUNCIL_ALIASES.has(n)) return { code: COUNCIL_ALIASES.get(n), recognised: true };
  const compact = n.replace(/ /g, '');
  if (india && IN_ABBREV[compact]) return { code: IN_ABBREV[compact], recognised: true };
  if (!india && n === 'gmc') return { code: 'UK-GMC', recognised: true };
  return { code: 'OTHER:' + n.toUpperCase().replace(/ /g, '-').slice(0, 60), recognised: false };
}

// ------------------------------------------------------------------ helpers
const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...extra } });
const fail = (status, error) => json({ ok: false, error }, status);
const htmlEsc = s => String(s ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const page = (title, body, status = 200) => new Response(`<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${htmlEsc(title)}</title>
<style>body{margin:0;font:15px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;background:#f6f7f9;color:#111827}main{max-width:620px;margin:40px auto;padding:24px;background:#fff;border:1px solid #e5e7eb;border-radius:8px}h1{font-size:18px;margin:0 0 12px}dl{display:grid;grid-template-columns:150px 1fr;gap:4px 12px;font-size:14px}dt{color:#6b7280}button{font:inherit;padding:8px 14px;border-radius:6px;border:1px solid #d1d5db;background:#fff;cursor:pointer;margin-right:8px}button.p{background:#1f4e79;color:#fff;border-color:#1f4e79}.m{color:#6b7280;font-size:13px}</style></head><body><main>${body}</main></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'same-origin', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'" } });

function toB64(buf) { let s = ''; new Uint8Array(buf).forEach(b => (s += String.fromCharCode(b))); return btoa(s); }
function fromB64url(str) {
  str = str.replace(/-/g, '+').replace(/_/g, '/'); while (str.length % 4) str += '=';
  const bin = atob(str); const out = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out;
}
async function sha256hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}
function randomHex(bytes) { return [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join(''); }
function randomCode() { const n = crypto.getRandomValues(new Uint32Array(1))[0] % 1000000; return String(n).padStart(6, '0'); }
function safeEqual(a, b) { if (a.length !== b.length) return false; let d = 0; for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const clean = (v, max) => (typeof v === 'string' ? v : '').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const nowIso = () => new Date().toISOString();
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const isHttpsUrl = u => { try { const x = new URL(u); return x.protocol === 'https:' && !!x.hostname; } catch { return false; } };
const maskEmail = e => { const [u, d] = String(e).split('@'); return (u ? u[0] + '***' : '***') + '@' + (d || ''); };

async function readJson(request, maxBytes = 20000) {
  const text = await request.text();
  if (text.length > maxBytes) throw new Error('too_large');
  return JSON.parse(text);
}

// ------------------------------------------------------------------ audit log (hash chain, append-only)
async function audit(env, actor, action, submissionId, detail) {
  const last = await env.DB.prepare('SELECT hash FROM audit_log ORDER BY id DESC LIMIT 1').first();
  const prev = last ? last.hash : '0'.repeat(64);
  const ts = nowIso();
  const detailStr = JSON.stringify(detail ?? null);
  const hash = await sha256hex(prev + JSON.stringify({ ts, actor, action, submissionId: submissionId ?? null, detail: detailStr }));
  await env.DB.prepare('INSERT INTO audit_log (ts, actor, action, submission_id, detail, prev_hash, hash) VALUES (?,?,?,?,?,?,?)')
    .bind(ts, actor, action, submissionId ?? null, detailStr, prev, hash).run();
}

async function verifyAuditChain(env) {
  const rows = (await env.DB.prepare('SELECT * FROM audit_log ORDER BY id ASC').all()).results;
  let prev = '0'.repeat(64);
  for (const r of rows) {
    const expected = await sha256hex(prev + JSON.stringify({ ts: r.ts, actor: r.actor, action: r.action, submissionId: r.submission_id ?? null, detail: r.detail }));
    if (r.prev_hash !== prev || r.hash !== expected) return { ok: false, brokenAtId: r.id, rows: rows.length };
    prev = r.hash;
  }
  return { ok: true, rows: rows.length };
}

async function auditHead(env) {
  const h = await env.DB.prepare('SELECT id, hash, ts FROM audit_log ORDER BY id DESC LIMIT 1').first();
  return h ? { id: h.id, hash: h.hash, ts: h.ts } : { id: 0, hash: '0'.repeat(64), ts: null };
}

// Compare the database with the anchors committed to GitHub (env.ANCHOR_URL = raw URL of anchors/audit-anchors.jsonl)
async function checkAnchors(env) {
  if (!env.ANCHOR_URL) return { configured: false };
  let text;
  try {
    const r = await fetch(env.ANCHOR_URL, { cf: { cacheTtl: 0 } });
    if (r.status === 404) return { configured: true, ok: true, checked: 0, mismatches: [], note: 'No anchors published yet.' };
    if (!r.ok) return { configured: true, ok: false, error: `Could not fetch anchors (HTTP ${r.status})` };
    text = await r.text();
  } catch { return { configured: true, ok: false, error: 'Could not fetch anchors' }; }
  const anchors = text.split('\n').map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(a => a && Number.isInteger(a.auditId));
  const mismatches = [];
  for (const a of anchors) {
    if (a.auditId === 0) continue;
    const row = await env.DB.prepare('SELECT hash FROM audit_log WHERE id=?').bind(a.auditId).first();
    if (!row) mismatches.push({ auditId: a.auditId, problem: 'entry missing from database' });
    else if (row.hash !== a.auditHash) mismatches.push({ auditId: a.auditId, problem: 'hash differs from GitHub anchor' });
  }
  const last = anchors[anchors.length - 1];
  return { configured: true, ok: mismatches.length === 0, checked: anchors.length, mismatches, lastAnchoredAt: last ? last.anchoredAt : null };
}

// ------------------------------------------------------------------ signing (ECDSA P-256, key held as a Worker secret)
let signKeyCache = null;
async function signingKey(env) {
  if (!env.SIGNING_KEY_JWK) throw new Error('SIGNING_KEY_JWK secret is not set');
  if (!signKeyCache) signKeyCache = await crypto.subtle.importKey('jwk', JSON.parse(env.SIGNING_KEY_JWK), { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  return signKeyCache;
}
async function signText(env, text) { return toB64(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, await signingKey(env), enc.encode(text))); }
async function keyId(env) {
  const pub = JSON.parse(env.PUBLIC_KEY_JWK || '{}');
  return (await sha256hex(`${pub.x}.${pub.y}`)).slice(0, 12);
}

async function rebuildRegistry(env) {
  const rows = (await env.DB.prepare(
    "SELECT name, degree, council, council_code, reg_no, institution, country, verdict, ruleset_hash, reviewed_at, identity_method FROM submissions WHERE status='approved' ORDER BY reviewed_at ASC"
  ).all()).results;
  const revoked = await env.DB.prepare("SELECT COUNT(*) AS c FROM submissions WHERE status='revoked'").first();
  // Transparency: every rejection is counted by build, verdict and reason (no personal data)
  const rejected = (await env.DB.prepare(
    "SELECT ruleset_hash, verdict, COALESCE(reject_reason, 'unspecified') AS reason, COUNT(*) AS c FROM submissions WHERE status='rejected' GROUP BY ruleset_hash, verdict, reason ORDER BY ruleset_hash, verdict, reason"
  ).all()).results;
  const pending = (await env.DB.prepare(
    "SELECT ruleset_hash, verdict, COUNT(*) AS c FROM submissions WHERE status='pending_review' GROUP BY ruleset_hash, verdict"
  ).all()).results;
  const prev = await env.DB.prepare('SELECT seq FROM registry_snapshot WHERE id=1').first();
  const seq = (prev ? prev.seq : 0) + 1;
  const now = new Date();
  const payload = JSON.stringify({
    schema: 'reticulocyte-cds-registry/2',
    seq,
    updatedAt: now.toISOString(),
    validUntil: new Date(now.getTime() + REGISTRY_VALID_DAYS * 86400000).toISOString(),
    keyId: await keyId(env),
    revokedCount: revoked ? revoked.c : 0,
    auditHead: await auditHead(env),
    transparency: {
      rejected: rejected.map(r => ({ rulesetHash: r.ruleset_hash, verdict: r.verdict, reason: r.reason, count: r.c })),
      pendingReview: pending.map(r => ({ rulesetHash: r.ruleset_hash, verdict: r.verdict, count: r.c }))
    },
    reviews: rows.map(r => ({
      name: r.name, degree: r.degree || '', council: r.council, councilCode: r.council_code, regNo: r.reg_no, institution: r.institution, country: r.country,
      date: (r.reviewed_at || '').slice(0, 10), verdict: r.verdict, status: 'registration_checked', rulesetHash: r.ruleset_hash,
      verification: r.identity_method || 'legacy'
    }))
  });
  const sig = await signText(env, payload);
  await env.DB.prepare('INSERT INTO registry_snapshot (id, seq, payload, signature, updated_at) VALUES (1,?,?,?,?) ON CONFLICT(id) DO UPDATE SET seq=excluded.seq, payload=excluded.payload, signature=excluded.signature, updated_at=excluded.updated_at')
    .bind(seq, payload, sig, now.toISOString()).run();
  return { payload, signature: sig };
}

async function getRegistry(env) {
  let snap = await env.DB.prepare('SELECT payload, signature FROM registry_snapshot WHERE id=1').first();
  if (snap) {
    const p = JSON.parse(snap.payload);
    if (new Date(p.validUntil).getTime() - Date.now() < 86400000) snap = null; // under 24h left: refresh now
  }
  if (!snap) snap = await rebuildRegistry(env);
  return snap;
}

// ------------------------------------------------------------------ bot protection, rate limits, email
async function checkTurnstile(env, token, ip, hosts = []) {
  if (!token || typeof token !== 'string') return false;
  if (env.ENVIRONMENT === 'dev' && token === 'DEV-TURNSTILE-PASS') return true; // local testing only; never active in production
  try {
    const body = new URLSearchParams({ secret: env.TURNSTILE_SECRET || '', response: token });
    if (ip) body.set('remoteip', ip);
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body });
    const j = await r.json().catch(() => ({}));
    if (j.success !== true) return false;
    if (hosts.length && j.hostname && !hosts.includes(j.hostname)) return false; // token must come from an allowed site
    return true;
  } catch {
    return false; // fail closed
  }
}

async function sendEmail(env, to, subject, text) {
  if (!env.RESEND_API_KEY) {
    if (env.ENVIRONMENT === 'dev') { console.log(`[dev email] to=${to} :: ${text}`); return; }
    throw new Error('email provider not configured');
  }
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [to], subject, text })
  });
  if (!r.ok) throw new Error('email send failed');
}

async function issueOtp(env, row) {
  const code = randomCode();
  const salt = randomHex(8);
  const hash = await sha256hex(`${salt}:${code}:${row.id}`);
  await env.DB.prepare('UPDATE submissions SET otp_hash=?, otp_salt=?, otp_expires=?, otp_attempts=0, otp_sends=otp_sends+1, otp_last_sent=? WHERE id=?')
    .bind(hash, salt, new Date(Date.now() + 15 * 60000).toISOString(), nowIso(), row.id).run();
  await sendEmail(env, row.email, 'Your sign-off confirmation code',
    `Your confirmation code for the Reticulocyte & Anemia Workup sign-off is ${code}.\nIt expires in 15 minutes. If you did not request it, ignore this email.`);
  return env.ENVIRONMENT === 'dev' ? code : undefined;
}

// ------------------------------------------------------------------ public routes
async function handleSubmit(request, env) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  let b; try { b = await readJson(request); } catch { return fail(400, 'Invalid request.'); }
  if (!(await checkTurnstile(env, b.turnstileToken, ip, allowedHosts(env, request)))) return fail(400, 'Bot check failed. Reload and try again.');

  const rec = {
    name: clean(b.name, 120), degree: clean(b.degree, 120), council: clean(b.council, 80), regNo: clean(b.regNo, 40),
    institution: clean(b.institution, 160), country: clean(b.country, 60), email: clean(b.email, 254).toLowerCase(),
    verdict: b.verdict, comments: clean(b.comments, 1000), rulesetHash: clean(b.rulesetHash, 64).toLowerCase(), toolVersion: clean(b.toolVersion, 20)
  };
  if (rec.name.length < 2 || rec.council.length < 2 || rec.regNo.length < 2 || rec.institution.length < 2 || rec.country.length < 2) return fail(400, 'Please complete all required fields.');
  if (!EMAIL_RE.test(rec.email)) return fail(400, 'A valid email address is required.');
  if (!VERDICTS.includes(rec.verdict)) return fail(400, 'Invalid verdict.');
  if (!/^[0-9a-f]{64}$/.test(rec.rulesetHash)) return fail(400, 'Missing build fingerprint.');
  if (b.consent !== true) return fail(400, 'Consent to public listing is required.');
  if (env.CURRENT_BUILD_HASH && rec.rulesetHash !== env.CURRENT_BUILD_HASH.toLowerCase()) return fail(409, 'This build is out of date. Reload the tool and review the current version.');
  const domain = rec.email.split('@')[1];
  if (env.REQUIRE_INSTITUTIONAL_EMAIL === 'true' && FREE_EMAIL.has(domain)) return fail(400, 'Please use your institutional (hospital or university) email address.');
  const council = canonicalCouncil(rec.council, rec.country);
  if (council.ambiguous) return fail(400, 'The licensing body name is ambiguous. Please write its full name (e.g. "National Medical Commission", "Gujarat Medical Council", "General Medical Council").');

  const ipHash = await sha256hex(`${env.IP_SALT || ''}:${ip}`);
  const emailHash = await sha256hex(`${env.IP_SALT || ''}:${rec.email}`);
  const hourAgo = new Date(Date.now() - 3600000).toISOString();
  const dayAgo = new Date(Date.now() - 86400000).toISOString();
  const byIp = await env.DB.prepare('SELECT COUNT(*) AS c FROM submissions WHERE ip_hash=? AND created_at>?').bind(ipHash, hourAgo).first();
  const byEmail = await env.DB.prepare('SELECT COUNT(*) AS c FROM submissions WHERE email_hash=? AND created_at>?').bind(emailHash, dayAgo).first();
  if (byIp.c >= 5 || byEmail.c >= 3) return fail(429, 'Too many submissions. Try again later.');

  const id = randomHex(16);
  const regNorm = rec.regNo.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const nameNorm = norm(rec.name).replace(/\b(dr|prof|mbbs|md|ms|dm|frcp|mrcp)\b/g, '').replace(/\s+/g, ' ').trim();
  try {
    await env.DB.prepare(`INSERT INTO submissions (id, created_at, name, degree, council, council_code, council_recognised, reg_no, reg_norm, name_norm, institution, country, email, email_hash, email_domain, verdict, comments, ruleset_hash, tool_version, ip_hash, status)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, 'pending_email')`)
      .bind(id, nowIso(), rec.name, rec.degree, rec.council, council.code, council.recognised ? 1 : 0, rec.regNo, regNorm, nameNorm,
        rec.institution, rec.country, rec.email, emailHash, domain, rec.verdict, rec.comments, rec.rulesetHash, rec.toolVersion || '', ipHash).run();
  } catch (e) {
    if (String(e).includes('UNIQUE')) return fail(409, 'A submission for this registration number and build already exists.');
    throw e;
  }
  await audit(env, 'public', 'submitted', id, { councilCode: council.code, regNo: rec.regNo, emailDomain: domain, verdict: rec.verdict });
  let devCode;
  try { devCode = await issueOtp(env, { id, email: rec.email }); }
  catch { return fail(502, 'Could not send the confirmation email. Try again shortly.'); }
  return json({ ok: true, id, ...(devCode ? { devCode } : {}) });
}

async function handleVerifyEmail(request, env) {
  let b; try { b = await readJson(request); } catch { return fail(400, 'Invalid request.'); }
  const id = clean(b.id, 40), code = clean(b.code, 10);
  const row = await env.DB.prepare('SELECT * FROM submissions WHERE id=?').bind(id).first();
  if (!row || row.status !== 'pending_email') return fail(400, 'Nothing to confirm.');
  if (row.otp_attempts >= 5) return fail(429, 'Too many wrong codes. Request a new code.');
  if (!row.otp_hash || new Date(row.otp_expires).getTime() < Date.now()) return fail(400, 'Code expired. Request a new code.');
  await env.DB.prepare('UPDATE submissions SET otp_attempts=otp_attempts+1 WHERE id=?').bind(id).run();
  const attempt = await sha256hex(`${row.otp_salt}:${code}:${row.id}`);
  if (!safeEqual(attempt, row.otp_hash)) return fail(400, 'Incorrect code.');
  await env.DB.prepare("UPDATE submissions SET status='pending_review', email_verified_at=?, otp_hash=NULL WHERE id=?").bind(nowIso(), id).run();
  await audit(env, 'public', 'email_verified', id, null);
  await rebuildRegistry(env); // pending counts are public
  return json({ ok: true });
}

async function handleResend(request, env) {
  let b; try { b = await readJson(request); } catch { return fail(400, 'Invalid request.'); }
  if (!(await checkTurnstile(env, b.turnstileToken, request.headers.get('CF-Connecting-IP'), allowedHosts(env, request)))) return fail(400, 'Bot check failed.');
  const row = await env.DB.prepare('SELECT * FROM submissions WHERE id=?').bind(clean(b.id, 40)).first();
  if (!row || row.status !== 'pending_email') return fail(400, 'Nothing to resend.');
  if (row.otp_sends >= 4) return fail(429, 'Resend limit reached.');
  if (row.otp_last_sent && Date.now() - new Date(row.otp_last_sent).getTime() < 60000) return fail(429, 'Please wait a minute before requesting another code.');
  let devCode; try { devCode = await issueOtp(env, row); } catch { return fail(502, 'Could not send the email.'); }
  return json({ ok: true, ...(devCode ? { devCode } : {}) });
}

async function handleRegistry(env) {
  const snap = await getRegistry(env);
  return json({ payload: snap.payload, signature: snap.signature }, 200, { 'Cache-Control': 'public, max-age=60', 'Access-Control-Allow-Origin': '*' });
}

// Public, signed audit head for external anchoring (no personal data). ?ids=1,5,9 also returns stored hashes for those ids.
async function handleAuditHead(env, url) {
  const head = await auditHead(env);
  const snap = await getRegistry(env);
  const reg = JSON.parse(snap.payload);
  const ids = (url.searchParams.get('ids') || '').split(',').map(x => parseInt(x, 10)).filter(n => Number.isInteger(n) && n > 0).slice(0, 500);
  const hashes = {};
  for (const id of ids) {
    const r = await env.DB.prepare('SELECT hash FROM audit_log WHERE id=?').bind(id).first();
    hashes[id] = r ? r.hash : null;
  }
  const body = JSON.stringify({ schema: 'reticulocyte-cds-audit-head/1', issuedAt: nowIso(), auditId: head.id, auditHash: head.hash, auditTs: head.ts,
    registrySeq: reg.seq, registryPayloadSha256: await sha256hex(snap.payload), keyId: await keyId(env), hashes });
  return json({ payload: body, signature: await signText(env, body) }, 200, { 'Access-Control-Allow-Origin': '*' });
}

// Identity-confirmation link (sent by the admin to an independently found address). GET shows a page; only POST changes state.
async function handleIdentity(request, env, url) {
  let token = '', action = '';
  if (request.method === 'GET') token = clean(url.searchParams.get('t') || '', 80);
  else {
    const ct = request.headers.get('Content-Type') || '';
    try {
      if (ct.includes('application/json')) { const b = await readJson(request, 2000); token = clean(b.t, 80); action = clean(b.action, 10); }
      else { const f = new URLSearchParams(await request.text()); token = clean(f.get('t') || '', 80); action = clean(f.get('action') || '', 10); }
    } catch { return page('Invalid request', '<h1>Invalid request</h1>', 400); }
  }
  if (!/^[0-9a-f]{64}$/.test(token)) return page('Link not valid', '<h1>This link is not valid</h1><p class="m">Please use the full link from the email.</p>', 400);
  const row = await env.DB.prepare('SELECT * FROM submissions WHERE identity_token_hash=?').bind(await sha256hex(token)).first();
  if (!row || row.identity_status !== 'pending' || row.status !== 'pending_review') return page('Link already used', '<h1>This link has already been used or has been withdrawn</h1>', 410);
  if (new Date(row.identity_token_expires).getTime() < Date.now()) return page('Link expired', '<h1>This link has expired</h1><p class="m">Ask the maintainer to send a new one.</p>', 410);
  const verdictLabel = { approve: 'Approve', approve_with_comments: 'Approve with comments', not_approved: 'Do not approve' }[row.verdict];
  if (request.method === 'GET') {
    return page('Confirm your review', `<h1>Did you submit this review?</h1>
      <p>A clinical review of the Reticulocyte &amp; Anemia Workup was submitted under the details below. Confirm only if it was you.</p>
      <dl><dt>Name</dt><dd>${htmlEsc(row.name)}${row.degree ? ', ' + htmlEsc(row.degree) : ''}</dd><dt>Licensing body</dt><dd>${htmlEsc(row.council)}</dd>
      <dt>Registration no.</dt><dd>${htmlEsc(row.reg_no)}</dd><dt>Institution</dt><dd>${htmlEsc(row.institution)}</dd>
      <dt>Verdict</dt><dd>${htmlEsc(verdictLabel)}</dd><dt>Submitted</dt><dd>${htmlEsc(row.created_at.slice(0, 10))}</dd></dl>
      <form method="POST" action="/api/identity"><input type="hidden" name="t" value="${htmlEsc(token)}">
      <button class="p" name="action" value="confirm" type="submit">Yes, this was me</button>
      <button name="action" value="deny" type="submit">No, this was not me</button></form>
      <p class="m">If you choose “not me”, the submission is rejected and recorded as possible impersonation.</p>`);
  }
  if (action === 'confirm') {
    await env.DB.prepare("UPDATE submissions SET identity_status='verified', identity_verified_at=?, identity_token_hash=NULL WHERE id=?").bind(nowIso(), row.id).run();
    await audit(env, 'reviewer', 'identity_confirmed', row.id, { method: 'independent_email', contactHint: row.identity_contact_hint });
    return page('Thank you', '<h1>Thank you — your identity is confirmed</h1><p class="m">The maintainer will now complete the registration check. Your review is published only after that.</p>');
  }
  if (action === 'deny') {
    await env.DB.prepare("UPDATE submissions SET identity_status='disputed', status='rejected', reject_reason='impersonation_reported', reviewed_by='reviewer-denied', reviewed_at=?, identity_token_hash=NULL WHERE id=?").bind(nowIso(), row.id).run();
    await audit(env, 'reviewer', 'identity_disputed', row.id, { method: 'independent_email', contactHint: row.identity_contact_hint });
    await rebuildRegistry(env);
    return page('Recorded', '<h1>Thank you — the submission has been rejected</h1><p class="m">It has been recorded as possible impersonation and will not be published.</p>');
  }
  return page('Invalid request', '<h1>Invalid request</h1>', 400);
}

// ------------------------------------------------------------------ admin auth (Cloudflare Access JWT, re-verified here)
let jwksCache = { at: 0, keys: null };
async function requireAdmin(request, env) {
  if (env.ENVIRONMENT === 'dev' && env.DEV_ADMIN_EMAIL) return env.DEV_ADMIN_EMAIL;
  const token = request.headers.get('Cf-Access-Jwt-Assertion');
  if (!token) throw new Response('Unauthorized', { status: 401 });
  const [h, p, s] = token.split('.');
  if (!h || !p || !s) throw new Response('Unauthorized', { status: 401 });
  const header = JSON.parse(new TextDecoder().decode(fromB64url(h)));
  const payload = JSON.parse(new TextDecoder().decode(fromB64url(p)));
  if (Date.now() - jwksCache.at > 3600000 || !jwksCache.keys) {
    const r = await fetch(`https://${env.ACCESS_TEAM_DOMAIN}/cdn-cgi/access/certs`);
    jwksCache = { at: Date.now(), keys: (await r.json()).keys || [] };
  }
  const jwk = jwksCache.keys.find(k => k.kid === header.kid);
  if (!jwk) throw new Response('Unauthorized', { status: 401 });
  const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(s), enc.encode(`${h}.${p}`));
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  const allowed = (env.ADMIN_EMAILS || '').toLowerCase().split(',').map(x => x.trim()).filter(Boolean);
  const email = String(payload.email || '').toLowerCase();
  const nowS = Date.now() / 1000;
  if (!ok || payload.exp < nowS || (payload.nbf && payload.nbf > nowS + 60) || payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}` || !aud.includes(env.ACCESS_AUD) || !allowed.includes(email)) {
    throw new Response('Forbidden', { status: 403 });
  }
  return email;
}

function lookupUrl(env, councilCode, reg) {
  let map = {}; try { map = JSON.parse(env.COUNCIL_LOOKUPS || '{}'); } catch { /* ignore */ }
  const url = map[councilCode];
  return url ? url.replace('{reg}', encodeURIComponent(reg)) : null;
}

async function handleAdmin(request, env, url) {
  const admin = await requireAdmin(request, env);
  const path = url.pathname;

  if (path === '/api/admin/pending' && request.method === 'GET') {
    const rows = (await env.DB.prepare("SELECT id, created_at, name, name_norm, degree, council, council_code, council_recognised, reg_no, reg_norm, institution, country, email, email_hash, email_domain, verdict, comments, ruleset_hash, email_verified_at, identity_status, identity_method, identity_contact_hint, identity_source_url, identity_sent_at, identity_verified_at FROM submissions WHERE status='pending_review' ORDER BY created_at ASC").all()).results;
    const items = [];
    for (const r of rows) {
      // Possible same person under another council spelling, registration or email on the same build
      const dup = await env.DB.prepare("SELECT COUNT(*) AS c FROM submissions WHERE id<>? AND ruleset_hash=? AND status IN ('pending_review','approved') AND (email_hash=? OR (name_norm<>'' AND name_norm=?) OR reg_norm=?)")
        .bind(r.id, r.ruleset_hash, r.email_hash, r.name_norm, r.reg_norm).first();
      const { email_hash, name_norm, reg_norm, ...rest } = r;
      items.push({ ...rest, freeEmail: FREE_EMAIL.has(r.email_domain), currentBuild: !env.CURRENT_BUILD_HASH || r.ruleset_hash === env.CURRENT_BUILD_HASH.toLowerCase(),
        lookupUrl: lookupUrl(env, r.council_code, r.reg_no), possibleDuplicate: dup.c > 0 });
    }
    return json({ ok: true, admin, items, rejectReasons: REJECT_REASONS, objectionRejectReasons: OBJECTION_REJECT_REASONS });
  }
  if (path === '/api/admin/approved' && request.method === 'GET') {
    const rows = (await env.DB.prepare("SELECT id, name, council, council_code, reg_no, institution, country, verdict, reviewed_by, reviewed_at, identity_method FROM submissions WHERE status='approved' ORDER BY reviewed_at DESC LIMIT 500").all()).results;
    return json({ ok: true, items: rows });
  }
  if (path === '/api/admin/audit' && request.method === 'GET') {
    const rows = (await env.DB.prepare('SELECT id, ts, actor, action, submission_id, detail FROM audit_log ORDER BY id DESC LIMIT 200').all()).results;
    return json({ ok: true, chain: await verifyAuditChain(env), anchors: await checkAnchors(env), head: await auditHead(env), items: rows });
  }

  // Independent identity confirmation: email a link to an address the ADMIN found (not the one the submitter typed)
  if (path === '/api/admin/identity/send' && request.method === 'POST') {
    const b = await readJson(request);
    const id = clean(b.id, 40), contact = clean(b.contactEmail, 254).toLowerCase(), source = clean(b.sourceUrl, 500);
    const row = await env.DB.prepare('SELECT * FROM submissions WHERE id=?').bind(id).first();
    if (!row || row.status !== 'pending_review') return fail(409, 'Submission is not pending review.');
    if (!EMAIL_RE.test(contact)) return fail(400, 'Enter the contact email you found.');
    if (!isHttpsUrl(source)) return fail(400, 'Enter the https:// page where you found this address (institution or council directory).');
    if (contact === row.email) return fail(400, 'This is the address the submitter typed, so it is not an independent channel. If you found this exact address on an institutional page, record it as "published institutional email" instead.');
    if (FREE_EMAIL.has(contact.split('@')[1])) return fail(400, 'Use an institutional address from a published directory, not a free webmail address.');
    if (row.identity_sends >= 3) return fail(429, 'Confirmation already sent 3 times. Use a phone call-back instead.');
    const token = randomHex(32);
    const base = (env.PUBLIC_API_URL || url.origin).replace(/\/$/, '');
    const link = `${base}/api/identity?t=${token}`;
    await env.DB.prepare("UPDATE submissions SET identity_status='pending', identity_method='independent_email', identity_contact_hint=?, identity_source_url=?, identity_token_hash=?, identity_token_expires=?, identity_sent_at=?, identity_sends=identity_sends+1 WHERE id=?")
      .bind(maskEmail(contact), source, await sha256hex(token), new Date(Date.now() + IDENTITY_TOKEN_DAYS * 86400000).toISOString(), nowIso(), id).run();
    try {
      await sendEmail(env, contact, 'Please confirm: clinical review submitted under your name',
        `A review of the Reticulocyte & Anemia Workup tool was submitted under your name:\n\n` +
        `Name: ${row.name}\nLicensing body: ${row.council}\nRegistration no.: ${row.reg_no}\nInstitution: ${row.institution}\nSubmitted: ${row.created_at.slice(0, 10)}\n\n` +
        `We found this address at ${source} and are writing to confirm it was you.\n` +
        `Open this link to confirm, or to report that it was not you (valid ${IDENTITY_TOKEN_DAYS} days):\n${link}\n\nIf you did not submit this review, please choose "No, this was not me".`);
    } catch { return fail(502, 'Could not send the confirmation email.'); }
    await audit(env, admin, 'identity_sent', id, { method: 'independent_email', contactHint: maskEmail(contact), sourceUrl: source });
    return json({ ok: true, ...(env.ENVIRONMENT === 'dev' ? { devLink: link } : {}) });
  }
  // Admin attestation for the other two methods (both need a public source and go into the audit log)
  if (path === '/api/admin/identity/attest' && request.method === 'POST') {
    const b = await readJson(request);
    const id = clean(b.id, 40), method = b.method, source = clean(b.sourceUrl, 500), note = clean(b.note, 500);
    const row = await env.DB.prepare('SELECT * FROM submissions WHERE id=?').bind(id).first();
    if (!row || row.status !== 'pending_review') return fail(409, 'Submission is not pending review.');
    if (!['published_institutional_email', 'phone_callback'].includes(method)) return fail(400, 'Invalid verification method.');
    if (!isHttpsUrl(source)) return fail(400, 'Enter the https:// page that lists this contact (institution or council directory).');
    if (note.length < 15) return fail(400, 'Describe what you checked (at least 15 characters).');
    if (method === 'published_institutional_email' && FREE_EMAIL.has(row.email_domain)) return fail(400, 'The submitter used a free webmail address; use an independent email or a phone call-back.');
    await env.DB.prepare("UPDATE submissions SET identity_status='verified', identity_method=?, identity_source_url=?, identity_contact_hint=?, identity_verified_at=?, identity_token_hash=NULL WHERE id=?")
      .bind(method, source, method === 'published_institutional_email' ? maskEmail(row.email) : 'phone (not stored)', nowIso(), id).run();
    await audit(env, admin, 'identity_attested', id, { method, sourceUrl: source, note });
    return json({ ok: true });
  }

  if (path === '/api/admin/decision' && request.method === 'POST') {
    const b = await readJson(request);
    const id = clean(b.id, 40), note = clean(b.note, 500);
    if (!['approve', 'reject'].includes(b.decision)) return fail(400, 'Invalid decision.');
    if (note.length < 5) return fail(400, 'A note (what you checked) is required.');
    const row = await env.DB.prepare('SELECT * FROM submissions WHERE id=?').bind(id).first();
    if (!row || row.status !== 'pending_review') return fail(409, 'Submission is not pending review.');

    if (b.decision === 'approve') {
      if (b.confirmedOnRegister !== true) return fail(400, 'Confirm you checked the council register.');
      if (row.identity_status !== 'verified') return fail(400, 'Identity has not been confirmed through an independent channel yet.');
      let code = row.council_code;
      const override = clean(b.councilCode, 20).toUpperCase();
      if (override) { if (!CODE_RE.test(override)) return fail(400, 'Council code must look like IN-NMC or UK-GMC.'); code = override; }
      if (code.startsWith('OTHER:') || code.startsWith('LEGACY:')) return fail(400, 'This licensing body is not recognised. Enter its council code (e.g. US-NYSED) before approving.');
      try {
        const res = await env.DB.prepare("UPDATE submissions SET status='approved', council_code=?, reviewed_by=?, reviewed_at=?, review_note=? WHERE id=? AND status='pending_review'")
          .bind(code, admin, nowIso(), note, id).run();
        if (!res.meta.changes) return fail(409, 'Submission is not pending review.');
      } catch (e) {
        if (String(e).includes('UNIQUE')) return fail(409, `Another live submission already uses ${code} ${row.reg_no} on this build.`);
        throw e;
      }
      await audit(env, admin, 'approved', id, { note, councilCode: code, identityMethod: row.identity_method });
    } else {
      const reason = b.reasonCode;
      if (!REJECT_REASONS.includes(reason)) return fail(400, 'Choose a rejection reason.');
      if (row.verdict === 'not_approved' && !OBJECTION_REJECT_REASONS.includes(reason)) return fail(400, 'A "do not approve" verdict can only be rejected for identity, registration, duplicate or abuse reasons — not disagreement.');
      const res = await env.DB.prepare("UPDATE submissions SET status='rejected', reject_reason=?, reviewed_by=?, reviewed_at=?, review_note=? WHERE id=? AND status='pending_review'")
        .bind(reason, admin, nowIso(), note, id).run();
      if (!res.meta.changes) return fail(409, 'Submission is not pending review.');
      await audit(env, admin, 'rejected', id, { note, reason, verdict: row.verdict });
    }
    await rebuildRegistry(env); // approvals AND rejections re-sign: rejection counts are public
    return json({ ok: true });
  }
  if (path === '/api/admin/revoke' && request.method === 'POST') {
    const b = await readJson(request);
    const id = clean(b.id, 40), reason = clean(b.reason, 500);
    if (reason.length < 5) return fail(400, 'A reason is required.');
    const res = await env.DB.prepare("UPDATE submissions SET status='revoked', reviewed_by=?, reviewed_at=?, review_note=? WHERE id=? AND status='approved'").bind(admin, nowIso(), reason, id).run();
    if (!res.meta.changes) return fail(409, 'Entry is not currently approved.');
    await audit(env, admin, 'revoked', id, { reason });
    await rebuildRegistry(env);
    return json({ ok: true });
  }
  return fail(404, 'Not found.');
}

// ------------------------------------------------------------------ CORS (public routes only; admin is never cross-origin)
function allowedOrigins(env) { return (env.ALLOWED_ORIGINS || '').split(',').map(x => x.trim().replace(/\/$/, '')).filter(Boolean); }
function allowedHosts(env, request) {
  const hosts = allowedOrigins(env).map(o => { try { return new URL(o).hostname; } catch { return ''; } }).filter(Boolean);
  hosts.push(new URL(request.url).hostname);
  return hosts;
}
function withCors(resp, extra) {
  const h = new Headers(resp.headers);
  Object.entries(extra).forEach(([k, v]) => h.set(k, v));
  return new Response(resp.body, { status: resp.status, headers: h });
}

// ------------------------------------------------------------------ feedback (see feedback.js)
const FB = feedbackRoutes({ json, fail, clean, readJson, sha256hex, randomHex, nowIso, checkTurnstile, allowedHosts, audit, EMAIL_RE });

// ------------------------------------------------------------------ router
export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path.startsWith('/api/admin/feedback')) { // same-origin only, no CORS
        const admin = await requireAdmin(request, env);
        return (await FB.handleAdmin(request, env, url, admin)) || fail(404, 'Not found.');
      }
      if (path.startsWith('/api/admin/')) return await handleAdmin(request, env, url); // same-origin only, no CORS

      const origin = request.headers.get('Origin');
      const okOrigin = !origin || origin === url.origin || allowedOrigins(env).includes(origin);
      const cors = origin && okOrigin ? { 'Access-Control-Allow-Origin': origin, Vary: 'Origin' } : { Vary: 'Origin' };

      if (path === '/api/identity') {
        if (request.method === 'POST' && origin && origin !== url.origin) return fail(403, 'Origin not allowed.'); // form must come from this Worker's own page
        if (request.method === 'GET' || request.method === 'POST') return await handleIdentity(request, env, url);
      }
      if (request.method === 'OPTIONS' && path.startsWith('/api/')) {
        if (!okOrigin) return new Response(null, { status: 403 });
        return new Response(null, { status: 204, headers: { ...cors, 'Access-Control-Allow-Methods': 'GET, POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type', 'Access-Control-Max-Age': '86400' } });
      }
      if (request.method === 'POST' && !okOrigin) return fail(403, 'Origin not allowed.');

      let resp;
      if (path === '/api/registry' && request.method === 'GET') resp = await handleRegistry(env);
      else if (path === '/api/audit-head' && request.method === 'GET') resp = await handleAuditHead(env, url);
      else if (path === '/api/submit' && request.method === 'POST') resp = await handleSubmit(request, env);
      else if (path === '/api/verify-email' && request.method === 'POST') resp = await handleVerifyEmail(request, env);
      else if (path === '/api/resend-code' && request.method === 'POST') resp = await handleResend(request, env);
      else if (path === '/api/feedback' && request.method === 'POST') resp = await FB.handleFeedback(request, env);
      else if (path === '/api/feedback/summary' && request.method === 'GET') resp = await FB.handleSummary(env);
      else resp = fail(404, 'Not found.');
      return withCors(resp, cors);
    } catch (e) {
      if (e instanceof Response) return e;
      console.error(e);
      return fail(500, 'Server error.');
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(rebuildRegistry(env)); // daily re-sign keeps validUntil fresh
    ctx.waitUntil(FB.purge(env));          // clear feedback IP hashes older than 30 days
  }
};
