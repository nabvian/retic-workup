// Page test for dist/index.html (run `node calculator/build.mjs` first).
// Checks: no errors, no network on load, presets, lab ranges drive the result, SI units, fingerprint, feedback payload.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');
const { JSDOM, VirtualConsole } = require('jsdom');
const html = fs.readFileSync(path.join(__dirname, '../dist/index.html'), 'utf8')
  // The published page points at the live API; this test starts with no server and adds a fake one below.
  .replace(/feedbackUrl: '[^']*'/, "feedbackUrl: ''").replace(/turnstileSiteKey: '[^']*'/, "turnstileSiteKey: ''");
const HASH = fs.readFileSync(path.join(__dirname, '../dist/BUILD_HASH'), 'utf8').trim();

(async () => {
  const results = []; const ok = (n, c, x = '') => results.push({ n, c: !!c, x });
  const errs = [], calls = [];
  const vc = new VirtualConsole(); vc.on('jsdomError', e => errs.push(String(e.message || e).slice(0, 300)));
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.github.io/retic-workup/', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(w) {
      Object.defineProperty(w, 'crypto', { value: crypto.webcrypto }); w.TextEncoder = TextEncoder;
      w.fetch = async (u, o) => { calls.push({ u, o }); return { ok: true, status: 200, json: async () => ({ ok: true, id: 'abcdef1234', serverAgrees: true }) }; };
    } });
  const w = dom.window, d = w.document, t = id => d.getElementById(id).textContent.replace(/\s+/g, ' ').trim();
  await new Promise(r => setTimeout(r, 300));
  const type = (id, v) => { const el = d.getElementById(id); el.value = v; el.dispatchEvent(new w.Event('input', { bubbles: true })); };
  const click = id => d.getElementById(id).dispatchEvent(new w.MouseEvent('click', { bubbles: true }));

  ok('no script errors', errs.length === 0, errs[0] || '');
  ok('no network request on load', calls.length === 0, String(calls.length));
  const i = html.indexOf('<script id="engine-script">'), j = html.indexOf('</script>', i);
  const fp = crypto.createHash('sha256').update(html.slice(i + '<script id="engine-script">'.length, j).replace(/\r\n/g, '\n')).digest('hex');
  ok('engine fingerprint equals BUILD_HASH', fp === HASH, fp.slice(0, 12));
  ok('page shows the fingerprint', t('foot-hash') === HASH.slice(0, 12), t('foot-hash'));

  ok('IDA preset: RPI 0.65, iron-restricted', t('t-rpi') === '0.65' && t('r-category').includes('iron-restricted'), t('r-category'));
  ok('no lab ranges: fallback notice lists Hb lower limit', !d.getElementById('fallback-note').classList.contains('hidden') && t('fallback-text').includes('Hb 12–15.5 g/dL'), t('fallback-text').slice(0, 90));
  ok('row tags say Fallback', t('tag-hb') === 'Fallback');

  // Lab range drives MCV class
  w.RetApp.loadPreset('sepsis');
  ok('sepsis preset (MCV 88, Ret-He 24) -> iron-restricted via Ret-He', t('r-rule').includes('Ret-He below'), t('r-rule'));
  type('lo-rethe', '23.5');
  ok('lab Ret-He lower limit 23.5 -> Ret-He 24 not low -> pattern changes', !t('r-rule').includes('Ret-He below') && t('tag-rethe') === 'Your lab', t('r-rule'));
  type('lo-rethe', '');

  // Anemia by lab lower limit vs WHO
  click('btn-clear-values');
  type('v-hb', '11.8'); type('v-hct', '35.5'); type('v-mcv', '88'); type('v-retic', '1.2'); type('v-rbc', '4.0');
  type('lo-hb', '11.6'); type('hi-hb', '15.0'); type('lo-hct', '35.5'); type('hi-hct', '44.9');
  ok('Hb 11.8 with lab lower limit 11.6 -> not anemic', t('r-pill') === 'Not anemic', t('r-pill'));
  ok('...and the page says lab and WHO disagree', !d.getElementById('sev-note').classList.contains('hidden') && t('sev-note').includes('disagree'), t('sev-note'));
  click('def-who');
  ok('switch to WHO 2024 definition -> anemic', t('r-pill') !== 'Not anemic', t('r-pill'));
  click('def-lab');

  // SI units: values convert, result unchanged
  const before = t('t-rpi');
  click('u-si');
  ok('SI: Hb shown as 118 g/L, Hct as 0.355 L/L', d.getElementById('v-hb').value === '118' && d.getElementById('v-hct').value === '0.355', d.getElementById('v-hb').value + ' ' + d.getElementById('v-hct').value);
  ok('SI: lab range converted too (116 g/L)', d.getElementById('lo-hb').value === '116');
  ok('SI: RPI unchanged', t('t-rpi') === before);
  click('u-conv');

  // Save ranges to profile (localStorage)
  click('btn-save-ranges');
  const store = JSON.parse(w.localStorage.getItem('retic-workup.labProfiles.v1'));
  ok('ranges saved to profile for adult female', store.profiles[0].groups.female.hb[0] === 11.6, JSON.stringify(store.profiles[0].groups.female.hb));

  // Feedback: disabled until consent; identifier blocked; payload shape
  w.RetApp.loadPreset('ida');
  ok('Send disabled before consent', d.getElementById('fb-send').disabled === true);
  click('fb-disagree'); d.getElementById('fb-c1').checked = true; d.getElementById('fb-c1').dispatchEvent(new w.Event('change'));
  d.getElementById('fb-c2').checked = true; d.getElementById('fb-c2').dispatchEvent(new w.Event('change'));
  ok('Send enabled after verdict + both boxes', d.getElementById('fb-send').disabled === false);
  d.getElementById('fb-comment').value = 'Patient UHID 12345, call 9876543210';
  ok('identifier scan finds UHID and phone', w.RetApp.findIdentifiers().length >= 2, w.RetApp.findIdentifiers().join('; '));
  click('fb-send');
  ok('no send while identifiers present', calls.length === 0 && t('fb-msg').includes('Remove possible identifiers'));
  d.getElementById('fb-comment').value = 'Would expect thal trait here; HbA2 was 5.1%';
  click('fb-send');
  ok('no feedback URL configured -> nothing sent, explains Save as file', calls.length === 0 && t('fb-msg').includes('Save as file'));
  w.APP_CONFIG.feedbackUrl = 'https://api.example.org/api/feedback';
  click('fb-send');
  await new Promise(r => setTimeout(r, 50));
  ok('with feedback URL: exactly one POST', calls.length === 1 && calls[0].o.method === 'POST');
  const body = JSON.parse(calls[0].o.body);
  ok('payload schema, values, ranges, result, verdict, consent', body.schema === 'retic-feedback/1' && body.case.values.hb === 8.8 && body.result.patternId === 'nonregen_iron_restricted' &&
    body.verdict.agree === false && body.consent.termsVersion && body.engine.buildHash === HASH && body.case.rangesResolved.hb.loSource === 'lab' && body.case.rangesResolved.rethe.loSource === 'fallback', JSON.stringify(body).slice(0, 140));
  ok('payload carries no free-text identifiers from other fields', !JSON.stringify(body).includes('UHID'));
  ok('thanks message shown', t('fb-msg').includes('Thank you'), t('fb-msg'));

  // Summary
  const s = w.RetApp.summaryText();
  ok('summary lists inputs with range source, pattern, build', s.includes('Hemoglobin: 8.8 g/dL') && s.includes('fallback') && s.includes('Pattern:') && s.includes('build ' + HASH.slice(0, 12)));

  // Infant group withheld
  d.getElementById('group-select').value = 'infant'; d.getElementById('group-select').dispatchEvent(new w.Event('change'));
  ok('infant group -> interpretation withheld', t('r-category').includes('not supported'), t('r-category'));
  ok('still no script errors', errs.length === 0, errs[0] || '');

  results.forEach(r => console.log(`${r.c ? 'PASS' : 'FAIL'}  ${r.n}${r.x ? '  [' + r.x + ']' : ''}`));
  const n = results.filter(r => r.c).length; console.log(`${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
})();
