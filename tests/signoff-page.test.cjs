// Sign-off page test: dist/signoff.html verifies a signed registry for this build and shows the transparency panel.
// Run after `node calculator/build.mjs`:  node tests/signoff-page.test.cjs
const fs = require('fs'); const crypto = require('crypto'); const { webcrypto } = crypto;
const { JSDOM, VirtualConsole } = require('jsdom');
(async () => {
  const results = []; const ok = (n, c, x = '') => results.push({ n, c: !!c, x });
  const kp = await webcrypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const p0 = await webcrypto.subtle.exportKey('jwk', kp.publicKey); const PUB = { kty: p0.kty, crv: p0.crv, x: p0.x, y: p0.y };
  const path = require('path');
  let html = fs.readFileSync(path.join(__dirname, '../dist/signoff.html'), 'utf8');
  const HASH = fs.readFileSync(path.join(__dirname, '../dist/BUILD_HASH'), 'utf8').trim();
  const idx = fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8');
  const i0 = idx.indexOf('<script id="engine-script">'), j0 = idx.indexOf('</script>', i0);
  const fpOf = () => crypto.createHash('sha256').update(idx.slice(i0 + 27, j0).replace(/\r\n/g, '\n')).digest('hex');
  html = html.replace(/publicKeyJwk: (null|\{[^}]*\})/, () => 'publicKeyJwk: ' + JSON.stringify(PUB)).replace(/anchorsUrl: '[^']*'/, "anchorsUrl: 'https://github.com/x/y/commits/main/anchors'");
  ok('sign-off page build hash = calculator engine fingerprint', fpOf() === HASH && html.includes(HASH), HASH.slice(0, 12));
  const payload = JSON.stringify({ schema: 'reticulocyte-cds-registry/2', seq: 7, updatedAt: new Date().toISOString(), validUntil: new Date(Date.now() + 6 * 864e5).toISOString(),
    keyId: 'x', revokedCount: 1, auditHead: { id: 42, hash: 'ab'.repeat(32), ts: new Date().toISOString() },
    transparency: { rejected: [{ rulesetHash: HASH, verdict: 'not_approved', reason: 'registration_not_found', count: 1 }, { rulesetHash: HASH, verdict: 'approve', reason: 'duplicate', count: 2 }, { rulesetHash: 'f'.repeat(64), verdict: 'approve', reason: 'spam_or_abuse', count: 5 }],
      pendingReview: [{ rulesetHash: HASH, verdict: 'approve', count: 3 }] },
    reviews: [{ name: 'Dr Asha Rao', degree: 'MD', council: 'NMC', councilCode: 'IN-NMC', regNo: 'ABC-12345', institution: 'City Hospital', country: 'India', date: '2026-12-01', verdict: 'approve', status: 'registration_checked', rulesetHash: HASH, verification: 'independent_email' },
      { name: 'Dr O Critic', degree: '', council: 'TNMC', councilCode: 'IN-TNMC', regNo: 'TN-2', institution: 'Madras Med', country: 'India', date: '2026-12-02', verdict: 'not_approved', status: 'registration_checked', rulesetHash: HASH, verification: 'phone_callback' }] });
  const sig = Buffer.from(await webcrypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, kp.privateKey, new TextEncoder().encode(payload))).toString('base64');
  const errs = []; const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(String(e.message || e).slice(0, 200)));
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://yourname.github.io/', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) { Object.defineProperty(w, 'crypto', { value: webcrypto }); w.TextEncoder = TextEncoder;
      w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ payload, signature: sig }) }); } });
  await new Promise(r => setTimeout(r, 1200));
  const d = dom.window.document, t = id => d.getElementById(id).textContent.replace(/\s+/g, ' ').trim();
  ok('registry verified online', t('registry-status-badge').includes('signature verified'), t('registry-status-badge'));
  ok('approval and objection counted on this build', t('stat-current') === '1' && t('stat-objections') === '1');
  const tr = t('registry-transparency');
  ok('transparency: rejected counts for this build only (3, not 8)', tr.includes('3 rejected submissions') && tr.includes('objections 1 (registration not found ×1)') && tr.includes('approvals 2 (duplicate ×2)'), tr.slice(0, 160));
  ok('transparency: pending, identity methods, audit head, anchors link', tr.includes('Awaiting review: 3') && tr.includes('independent email 1') && tr.includes('phone call-back 1') && tr.includes('#42') && !!d.querySelector('#registry-transparency a[href^="https://github.com"]'));
  // The form only goes live when SUBMISSIONS_OPEN is true; otherwise the page says so and points to the calculator's feedback box
  const formState = src => { const w = new JSDOM(src, { runScripts: 'dangerously', url: 'https://yourname.github.io/', virtualConsole: vc,
    beforeParse(x) { Object.defineProperty(x, 'crypto', { value: webcrypto }); x.TextEncoder = TextEncoder; x.fetch = async () => ({ ok: true, status: 200, json: async () => ({ payload, signature: sig }) }); } });
    return new Promise(r => setTimeout(() => { const h = id => w.window.document.getElementById(id).classList.contains('hidden'); r({ submitHidden: h('btn-submit-review'), noteHidden: h('sub-closed-note'), submitUrl: w.window.REGISTRY_CONFIG.submitUrl }); }, 600)); };
  const setOpen = v => html.replace(/SUBMISSIONS_OPEN = (true|false)/, 'SUBMISSIONS_OPEN = ' + v);
  const closed = await formState(setOpen(false)), open = await formState(setOpen(true));
  ok('sign-off closed: no submit button, note shown', closed.submitHidden && !closed.noteHidden && closed.submitUrl === '');
  ok('sign-off open: submit button shown, note hidden', !open.submitHidden && open.noteHidden && open.submitUrl.endsWith('/api/submit'));
  const bad = new JSDOM(html, { runScripts: 'dangerously', url: 'https://yourname.github.io/', pretendToBeVisual: true,
    beforeParse(w) { Object.defineProperty(w, 'crypto', { value: webcrypto }); w.TextEncoder = TextEncoder;
      w.fetch = async () => ({ ok: true, status: 200, json: async () => ({ payload: payload.replace('"count":2', '"count":0'), signature: sig }) }); } });
  await new Promise(r => setTimeout(r, 1200));
  const bd = bad.window.document;
  ok('tampered transparency figures: signature fails, nothing shown', bd.getElementById('registry-status-badge').textContent.includes('INVALID') && bd.getElementById('registry-transparency').textContent.trim() === '');
  ok('no script errors', errs.length === 0, errs[0] || '');
  results.forEach(r => console.log(`${r.c ? 'PASS' : 'FAIL'}  ${r.n}${r.x ? '  [' + r.x + ']' : ''}`));
  const n = results.filter(r => r.c).length; console.log(`${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
})();
