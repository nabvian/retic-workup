// Parity check: the extracted engine (with no lab ranges entered, so every range is the fallback)
// must give the same numbers, pattern, severity class and pitfalls as the v0.1.0 page logic.
// Run: node tests/legacy-parity.test.cjs   (needs jsdom; legacy page in legacy/index.v0.1.0.html)
const fs = require('fs'); const path = require('path');
const { JSDOM, VirtualConsole } = require('jsdom');
const E = require('../engine/retic-engine.js');
const T = JSON.parse(fs.readFileSync(path.join(__dirname, '../engine/thresholds.json'), 'utf8'));
E.setDefaultThresholds(T);

const html = fs.readFileSync(path.join(__dirname, '../legacy/index.v0.1.0.html'), 'utf8');
const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.org/', pretendToBeVisual: true, virtualConsole: new VirtualConsole(),
  beforeParse(w) { w.fetch = async () => ({ ok: false, status: 404, json: async () => ({}) }); } });
const w = dom.window;

function oldId(cat) {
  const c = cat.replace(/\s+/g, ' ');
  if (c.startsWith('Interpretation withheld')) return 'withheld_preanalytical';
  if (c.startsWith('Reticulocytosis without anemia')) return 'nonanemic_reticulocytosis';
  if (c.startsWith('Microcytosis without anemia')) return 'nonanemic_thal_suspect';
  if (c.startsWith('Iron-restricted erythropoiesis without anemia')) return 'nonanemic_iron_restricted';
  if (c.startsWith('Balanced steady-state')) return 'nonanemic_steady_state';
  if (c.startsWith('Regenerative (RPI')) return 'regenerative_rpi';
  if (c.startsWith('Regenerative (ARC')) return 'regenerative_arc';
  if (c.startsWith('Early regenerative surge')) return 'early_regenerative_surge';
  if (c.startsWith('High IRF')) return 'ineffective_erythropoiesis';
  if (c.startsWith('Microcytic, non-regenerative')) return 'nonregen_thal_suspect';
  if (c.startsWith('Non-regenerative + iron-restricted')) return 'nonregen_iron_restricted';
  if (c.startsWith('Severe reticulocytopenia')) return 'severe_reticulocytopenia';
  if (c.startsWith('Non-regenerative macrocytic')) return 'nonregen_macrocytic';
  if (c.startsWith('Non-regenerative normocytic')) return 'nonregen_normocytic';
  return 'UNKNOWN:' + c;
}
function oldSev(s) {
  if (s.startsWith('Non-anemic')) return 'none';
  if (s.startsWith('Critical')) return 'critical';
  if (s.startsWith('Low Hct')) return 'low_hct_verify';
  if (s.includes('severe')) return 'severe';
  if (s.includes('moderate')) return 'moderate';
  if (s.includes('mild')) return 'mild';
  return 'UNKNOWN';
}
const PIT = { ferritin_acute_phase: 'ferritin_acute_phase', thal_trait_india: 'thal_trait', mixed_b12_iron: 'mixed_b12_iron', ckd_transfusion_hepcidin: 'transfusion_sepsis', early_tx_surge: 'early_treatment' };

function runOld(group, x) {
  w.eval(`state.region='who'; state.demographic=${JSON.stringify(group)}; state.unitSystem='conventional'; state.crcMode='standard45';`);
  for (const k of ['hb', 'hct', 'mcv', 'retic', 'rbc', 'rethe', 'irf', 'wbc', 'plt', 'rdw']) w.eval(`state.${k}=${x[k] === null || x[k] === undefined ? 'null' : x[k]};`);
  return w.eval(`(function(){ const m = evaluatePatientState(); if (!m.valid) return { valid:false };
    const d = buildDiagnosticDecision(m);
    return { valid:true, rpi:m.rpi, crc:m.crc, arc:m.arc_k_ul, anemic:m.isAnemic, sev:m.anemiaSeverity, cat:d.category,
      pits: CLINICAL_PITFALLS.filter(p => !m.hasMchcDiscordance && p.isTriggered(m)).map(p => p.id) }; })()`);
}

let n = 0, fails = [];
function compare(label, group, x) {
  n++;
  const o = runOld(group, x), r = E.evaluate(Object.assign({ group }, x));
  if (!o.valid) { if (r.valid) fails.push(`${label}: old invalid, new valid`); return; }
  if (!r.valid) { fails.push(`${label}: new invalid (${r.status})`); return; }
  const errs = [];
  if (Math.abs(o.rpi - r.metrics.rpi) > 1e-9) errs.push(`rpi ${o.rpi} vs ${r.metrics.rpi}`);
  if (Math.abs(o.crc - r.metrics.crc) > 1e-9) errs.push('crc');
  if (Math.abs(o.arc - r.metrics.arc) > 1e-9) errs.push('arc');
  if (o.anemic !== r.flags.anemic) errs.push('anemic');
  if (oldSev(o.sev) !== r.severity.id) errs.push(`severity ${o.sev} vs ${r.severity.id}`);
  if (oldId(o.cat) !== r.pattern.id) errs.push(`pattern ${oldId(o.cat)} vs ${r.pattern.id}`);
  const op = o.pits.map(p => PIT[p]).sort().join(','), np = r.pitfalls.map(p => p.id).sort().join(',');
  if (op !== np) errs.push(`pitfalls ${op} vs ${np}`);
  if (errs.length) fails.push(`${label} ${JSON.stringify(x)}: ${errs.join('; ')}`);
}

const presets = w.eval('CLINICAL_PRESETS');
for (const [k, p] of Object.entries(presets)) compare('preset ' + k, 'female', p);

// Deterministic random sweep
let seed = 42; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
const groups = ['female', 'male', 'preg1', 'preg2', 'preg3', 'adol', 'child', 'peds2459', 'peds623'];
const between = (a, b, dp) => Number((a + rnd() * (b - a)).toFixed(dp));
const maybe = (v) => (rnd() < 0.35 ? null : v);
for (let i = 0; i < 6000; i++) {
  const hb = between(3, 18, 1);
  const hct = rnd() < 0.1 ? between(8, 60, 1) : Number((hb * between(2.7, 3.3, 2)).toFixed(1));
  compare('sweep ' + i, groups[Math.floor(rnd() * groups.length)], {
    hb, hct, mcv: between(55, 125, 1), retic: between(0.1, 20, 1), rbc: maybe(between(1.2, 7, 2)),
    rethe: maybe(between(15, 40, 1)), irf: maybe(between(0.5, 40, 1)), wbc: maybe(between(0.5, 15, 1)),
    plt: maybe(Math.round(between(10, 500, 0))), rdw: maybe(between(11, 25, 1))
  });
}
fails.slice(0, 15).forEach(f => console.log('FAIL ' + f));
console.log(`${n - fails.length}/${n} cases match the v0.1.0 page`);
process.exit(fails.length ? 1 : 0);
