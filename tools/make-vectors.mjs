// Regenerates tests/test-vectors.json from the engine. Run only after a reviewed change to the rules,
// and read the diff: every changed expectation is a clinical change that needs a clinical reviewer.
// Run: node tools/make-vectors.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('../engine/retic-engine.js');
const T = JSON.parse(fs.readFileSync(new URL('../engine/thresholds.json', import.meta.url)));
E.setDefaultThresholds(T);

const P = {
  ida:             { hb: 8.8,  hct: 26.0, mcv: 72.0,  retic: 2.2,  rbc: 4.10, rethe: 20.5, irf: 10.5 },
  thal:            { hb: 10.4, hct: 32.0, mcv: 64.0,  retic: 2.8,  rbc: 5.65, rethe: 21.0, irf: 12.0 },
  basic_lab:       { hb: 8.5,  hct: 25.0, mcv: 71.0,  retic: 1.8,  rbc: 3.90 },
  aiha:            { hb: 7.8,  hct: 24.0, mcv: 108.0, retic: 18.5, rbc: 2.30, rethe: 33.0, irf: 34.0 },
  post_tx:         { hb: 8.9,  hct: 27.0, mcv: 76.0,  retic: 4.2,  rbc: 3.80, rethe: 30.5, irf: 28.5 },
  sepsis:          { hb: 9.6,  hct: 29.0, mcv: 88.0,  retic: 1.9,  rbc: 3.30, rethe: 24.0, irf: 13.5 },
  mds:             { hb: 8.2,  hct: 25.0, mcv: 104.0, retic: 1.6,  rbc: 2.40, rethe: 31.5, irf: 24.5 },
  critical_hct:    { hb: 4.1,  hct: 12.0, mcv: 68.0,  retic: 1.5,  rbc: 1.85, rethe: 18.5, irf: 14.0 },
  cold_agglutinin: { hb: 9.5,  hct: 19.0, mcv: 118.0, retic: 6.5,  rbc: 1.60, rethe: 32.0, irf: 22.0 }
};
const cases = [];
for (const [k, v] of Object.entries(P)) cases.push({ id: 'preset-' + k, note: 'Example preset (adult female), no lab ranges entered', input: { group: 'female', ...v } });
const add = (id, note, input, options) => cases.push({ id, note, input, options });
add('aplasia-pure-red-cell', 'ARC < 20 with normal WBC and platelets', { group: 'male', hb: 7.0, hct: 21, mcv: 92, retic: 0.3, rbc: 2.3, irf: 1.5, wbc: 6.2, plt: 230 });
add('aplasia-pancytopenia', 'ARC < 20 with low WBC and platelets', { group: 'male', hb: 6.8, hct: 20.5, mcv: 101, retic: 0.2, rbc: 2.0, wbc: 1.9, plt: 18 });
add('regen-by-arc', 'Regenerative by ARC rule (RPI 2.0-2.49)', { group: 'male', hb: 10.5, hct: 32, mcv: 95, retic: 5.0, rbc: 3.4 });
add('non-anemic-reticulocytosis', 'Hb in range, ARC above upper limit', { group: 'male', hb: 14.2, hct: 42, mcv: 90, retic: 3.5, rbc: 4.7 });
add('non-anemic-thal-trait', 'Hb in range, microcytic, Mentzer < 13', { group: 'male', hb: 13.4, hct: 42, mcv: 63, retic: 1.4, rbc: 6.6, rdw: 13.8 });
add('non-anemic-steady', 'Normal values', { group: 'female', hb: 13.2, hct: 40, mcv: 89, retic: 1.1, rbc: 4.5, rethe: 32 });
add('low-hct-verify', 'Hb at cutoff, Hct below range', { group: 'female', hb: 12.1, hct: 35.0, mcv: 88, retic: 1.0 });
add('pregnancy-2nd-moderate', 'WHO 2024 group-specific severity', { group: 'preg2', hb: 9.0, hct: 27.5, mcv: 84, retic: 1.2 });
add('child-6-23m-severe', 'WHO 2024 group-specific severity', { group: 'peds623', hb: 6.5, hct: 20.5, mcv: 70, retic: 1.0 });
add('infant-unsupported', 'No WHO cutoff under 6 months', { group: 'infant', hb: 10.0, hct: 30, mcv: 95, retic: 2.0 });
add('missing-core', 'Retic not entered', { group: 'male', hb: 10.0, hct: 30, mcv: 90 });
add('lab-hb-lower-than-who', 'Lab lower limit 11.6 vs WHO 12.0, Hb 11.8', { group: 'female', hb: 11.8, hct: 35.5, mcv: 88, retic: 1.2, rbc: 4.0 },
  { labRanges: { hb: [11.6, 15.0], hct: [35.5, 44.9], mcv: [78.2, 97.9], rbc: [3.92, 5.13] } });
add('lab-hb-higher-than-who', 'Lab lower limit 12.2 vs WHO 12.0, Hb 12.1', { group: 'female', hb: 12.1, hct: 37, mcv: 88, retic: 1.2 }, { labRanges: { hb: [12.2, 15.5], hct: [36, 46] } });
add('lab-rethe-cutoff', 'Ret-He 29 with lab lower limit 30', { group: 'female', hb: 9.5, hct: 29, mcv: 81, retic: 1.0, rethe: 29.0 }, { labRanges: { rethe: [30.0, 37.0] } });
add('lab-mcv-cutoff', 'MCV 81 with lab lower limit 83', { group: 'female', hb: 9.5, hct: 29, mcv: 81, retic: 1.0 }, { labRanges: { mcv: [83, 101] } });
add('lab-pediatric-wbc', 'Child, WBC 4.5 with lab lower limit 5.0', { group: 'child', hb: 9.0, hct: 27, mcv: 80, retic: 0.2, rbc: 3.4, wbc: 4.5, plt: 140 }, { labRanges: { wbc: [5.0, 14.5], plt: [150, 450] } });
add('who-definition-option', 'anemiaDefinition = who2024 overrides lab limit', { group: 'female', hb: 11.8, hct: 35.5, mcv: 88, retic: 1.2 }, { anemiaDefinition: 'who2024', labRanges: { hb: [11.6, 15.0] } });
add('crc-group-adjusted', 'CRC uses the group normal Hct (42% for adult female)', { group: 'female', hb: 8.8, hct: 26, mcv: 72, retic: 2.2 }, { crcMode: 'groupAdjusted' });

const vectors = cases.map(c => {
  const r = E.evaluate(c.input, c.options || {});
  const expected = { status: r.status };
  if (r.pattern) expected.pattern = r.pattern.id;
  if (r.valid) { expected.severity = r.severity.id; expected.rpi = r.metrics.rpi.toFixed(2); expected.arc = r.metrics.arc.toFixed(1); expected.pitfalls = r.pitfalls.map(p => p.id); }
  return { id: c.id, note: c.note, input: c.input, ...(c.options ? { options: c.options } : {}), expected };
});
const out = { schema: 'retic-workup-test-vectors/1', engineVersion: E.ENGINE_VERSION, thresholdsVersion: T.version,
  units: 'Conventional: Hb g/dL, Hct %, MCV fL, retic %, RBC x10^6/uL, Ret-He pg, IRF %, RDW-CV %, WBC and platelets x10^9/L',
  howToUse: 'Feed input and options to RetEngine.evaluate (or your own port) and compare with expected. rpi is rounded to 2 decimals, arc to 1.',
  vectors };
fs.writeFileSync(new URL('../tests/test-vectors.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
console.log(`wrote ${vectors.length} vectors`);
