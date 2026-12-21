// Report flow in the built page (jsdom): read -> review -> confirm -> result; units shown as on the report; batch; feedback metadata.
// Run after `node calculator/build.mjs`:  node tests/report-flow.test.cjs
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const html = fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8');
const fx = f => fs.readFileSync(path.join(__dirname, 'fixtures/reports', f), 'utf8');

(async () => {
  const results = []; const ok = (n, c, x = '') => results.push({ n, c: !!c, x });
  const errs = [], calls = [];
  const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(String(e.message || e).slice(0, 300)));
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.github.io/retic-workup/', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) { Object.defineProperty(w, 'crypto', { value: crypto.webcrypto }); w.TextEncoder = TextEncoder; w.fetch = async (u, o) => { calls.push({ u, o }); return { ok: true, status: 200, json: async () => ({ ok: true, id: 'x' }) }; }; } });
  const w = dom.window, d = w.document, t = id => d.getElementById(id).textContent.replace(/\s+/g, ' ').trim(), v = id => d.getElementById(id).value;
  await new Promise(r => setTimeout(r, 300));
  const A = w.RetApp;

  // 1. Indian report: units on the page match the report
  let out = A.readText('cbc-india.txt', fx('india-cbc.txt'), 'text');
  ok('report read into a case', out.case && out.case.extracted.length === 10, out.error || out.case.extracted.join(','));
  A.showCase(out.index);
  ok('case bar shows the report as "needs review"', !d.getElementById('cases-bar').classList.contains('hidden') && t('case-chips').includes('needs review'));
  ok('review card shown; result withheld until checked', !d.getElementById('review').classList.contains('hidden') && t('r-pill') === 'Review needed' && t('t-rpi') === '—');
  ok('platelets shown as 1.5 lakhs/cumm with range 1.5-4.1', v('v-plt') === '1.5' && v('u-plt') === 'lakh/uL' && v('lo-plt') === '1.5' && v('hi-plt') === '4.1', [v('v-plt'), v('u-plt'), v('lo-plt')].join(' '));
  ok('WBC shown as 6500 /cumm, range 4000-10000', v('v-wbc') === '6500' && v('u-wbc') === '/uL' && v('hi-wbc') === '10000');
  ok('Hb shown in g/dL with the report range', v('v-hb') === '8.8' && v('lo-hb') === '12' && v('hi-hb') === '15');
  ok('ranges tagged "Report"', t('tag-hb') === 'Report' && t('tag-plt') === 'Report');
  ok('review table lists "as reported" and "used" for platelets', t('rv-table').includes('lakhs/cumm') && t('rv-table').includes('150 ×10⁹/L'));
  ok('group suggested from the report (adult female)', v('group-select') === 'female' && t('rv-group').includes('from the report'));
  ok('feedback cannot be sent before review', d.getElementById('fb-send').disabled);

  A.confirmCase();
  ok('after confirming: result shown', t('r-pill').startsWith('Hypoproliferative') && t('t-rpi') !== '—', t('r-pill'));
  ok('result uses the report ranges: no fallback used, notice hidden', d.getElementById('fallback-note').classList.contains('hidden') && A.state.result.rangesFromFallback.length === 0, A.state.result.rangesFromFallback.join());
  const rpiReport = t('t-rpi');
  // same values typed by hand in the tool's own units give the same result
  const E = w.RetEngine, r2 = E.evaluate({ group: 'female', hb: 8.8, hct: 26, mcv: 72, retic: 2.2, rbc: 3.61, rethe: 20.5, irf: 10.5, rdw: 17.8, wbc: 6.5, plt: 150 },
    { labRanges: { hb: [12, 15], hct: [36, 46], mcv: [83, 101], rbc: [3.8, 4.8], retic: [0.5, 2.5], rethe: [28, 36], irf: [2.3, 13.4], rdw: [11.6, 14], wbc: [4, 10], plt: [150, 410] } });
  ok('page result from the report = engine result from converted values', rpiReport === r2.metrics.rpi.toFixed(2) && t('r-category') === r2.pattern.category, rpiReport + ' ' + r2.pattern.category);
  ok('status chip turns "checked"', t('case-chips').includes('checked'));

  // 2. clinician correction is recorded (as metadata only)
  const el = d.getElementById('v-retic'); el.value = '2.4'; el.dispatchEvent(new w.Event('input', { bubbles: true }));
  const meta = A.buildPayload().case.input;
  ok('correction recorded: retic', meta.method === 'text' && meta.corrected.join() === 'retic' && meta.extracted.length === 10 && meta.reportUnits.plt === 'lakh/uL', JSON.stringify(meta));
  const payload = JSON.stringify(A.buildPayload());
  ok('feedback payload has no file name, no report lines, no patient name', !payload.includes('cbc-india') && !payload.includes('TEST PATIENT') && !payload.includes('Biological'));
  ok('feedback payload values are in the tool units (plt 150)', A.buildPayload().case.values.plt === 150);
  el.value = '2.2'; el.dispatchEvent(new w.Event('input', { bubbles: true }));
  ok('undoing the edit clears the correction', A.buildPayload().case.input.corrected.length === 0);

  // 3. second report in SI units -> batch
  out = A.readText('cbc-si.txt', fx('si-europe.txt'), 'text'); A.showCase(out.index);
  ok('SI report: Hb shown as 88 g/L, Hct 0.26 L/L, Ret-He in fmol', v('v-hb') === '88' && v('u-hb') === 'g/L' && v('v-hct') === '0.26' && v('u-hct') === 'L/L' && v('u-rethe') === 'fmol');
  ok('SI report: group male from the report', v('group-select') === 'male');
  const rows = A.batchRows();
  ok('batch: report 1 checked with a pattern, report 2 needs review', rows.length === 2 && rows[0].status === 'checked' && rows[0].r && rows[0].r.patternId && rows[1].status === 'needs review' && rows[1].r === null);
  d.getElementById('btn-batch').click();
  ok('batch summary opens with both reports', !d.getElementById('batch-modal').classList.contains('hidden') && t('bm-table').includes('cbc-india.txt') && t('bm-table').includes('needs review'));

  // 4. report missing a core value: cannot confirm until typed
  out = A.readText('partial.txt', 'Hb 9.1 g/dL 12-15\nHct 28 % 36-46\nMCV 80 fL 83-101', 'paste'); A.showCase(out.index);
  ok('missing retic: confirm disabled, asks to type it', d.getElementById('btn-confirm').disabled && t('rv-missing').includes('Retic %'));
  const er = d.getElementById('v-retic'); er.value = '1.0'; er.dispatchEvent(new w.Event('input', { bubbles: true }));
  ok('after typing retic: confirm enabled, value recorded as added', !d.getElementById('btn-confirm').disabled && A.buildPayload().case.input.added.includes('retic'));

  // 5. presets leave report mode; nothing was sent at any point
  A.loadPreset('ida');
  ok('preset leaves report mode', d.getElementById('review').classList.contains('hidden') && t('t-rpi') === '0.65');
  ok('no network request during the whole flow', calls.length === 0, String(calls.length));
  ok('no script errors', errs.length === 0, errs[0] || '');

  results.forEach(r => console.log(`${r.c ? 'PASS' : 'FAIL'}  ${r.n}${r.x && !r.c ? '  [' + r.x + ']' : ''}`));
  const n = results.filter(r => r.c).length; console.log(`${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
})();
