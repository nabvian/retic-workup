// Engine tests: hand-written checks of lab-range behaviour, then the published test vectors.
// Run: node tests/engine.test.mjs
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('../engine/retic-engine.js');
const T = JSON.parse(fs.readFileSync(new URL('../engine/thresholds.json', import.meta.url)));
E.setDefaultThresholds(T);

const results = [];
const ok = (name, cond, extra = '') => results.push({ name, pass: !!cond, extra });
const ida = { group: 'female', hb: 8.8, hct: 26.0, mcv: 72.0, retic: 2.2, rbc: 4.10, rethe: 20.5, irf: 10.5 };

// 1. Formulas
{
  const r = E.evaluate(ida);
  const mat = Math.max(1, Math.min(2.5, 1 + 0.05 * (45 - 26)));
  ok('CRC = retic x Hct/45', Math.abs(r.metrics.crc - 2.2 * 26 / 45) < 1e-12);
  ok('RPI = CRC / continuous maturation', Math.abs(r.metrics.rpi - (2.2 * 26 / 45) / mat) < 1e-12, r.metrics.rpi.toFixed(2));
  ok('ARC = retic% x RBC x 1000', Math.abs(r.metrics.arc - 0.022 * 4.10 * 1000) < 1e-9);
  ok('Mentzer = MCV/RBC', Math.abs(r.metrics.mentzer - 72 / 4.10) < 1e-12);
  ok('Sehgal = MCV^2/RBC', Math.abs(r.metrics.sehgal - 72 * 72 / 4.10) < 1e-9);
  ok('IDA preset -> non-regenerative iron-restricted', r.pattern.id === 'nonregen_iron_restricted', r.pattern.id);
  ok('no lab ranges -> every used range listed as fallback', r.rangesFromFallback.includes('hb.lo') && r.rangesFromFallback.includes('rethe.lo'));
}
// 2. Lab ranges take precedence
{
  const r = E.evaluate({ group: 'female', hb: 11.8, hct: 35.5, mcv: 88, retic: 1.2, rbc: 4.0 },
    { labRanges: { hb: [11.6, 15.0], hct: [35.5, 44.9], mcv: [78.2, 97.9], rbc: [3.92, 5.13], arc: [30, 110], retic: [0.6, 2.7] } });
  ok('Hb 11.8 with lab lower limit 11.6 -> not anemic by lab', r.flags.anemic === false && r.flags.anemicByLab === false);
  ok('... but below WHO 2024 cutoff 12.0, and the disagreement is reported', r.flags.anemicByWho2024 === true && r.anemia.definitionsDisagree === true);
  ok('hb.lo came from the lab, not fallback', r.ranges.hb.loSource === 'lab' && !r.rangesFromFallback.includes('hb.lo'));
  const w = E.evaluate({ group: 'female', hb: 11.8, hct: 35.5, mcv: 88, retic: 1.2, rbc: 4.0 }, { anemiaDefinition: 'who2024', labRanges: { hb: [11.6, 15.0] } });
  ok('anemiaDefinition who2024 -> anemic', w.flags.anemic === true && w.anemia.basis === 'who2024');
  const b = E.evaluate({ group: 'female', hb: 12.1, hct: 37, mcv: 88, retic: 1.2 }, { labRanges: { hb: [12.2, 15.5] } });
  ok('lab lower limit above WHO -> anemic, severity "below lab only"', b.flags.anemic && b.severity.id === 'below_lab_only', b.severity.id);
}
{
  const base = { group: 'female', hb: 9.5, hct: 29, mcv: 81, retic: 1.0, rethe: 29.0 };
  const r1 = E.evaluate(base);
  const r2 = E.evaluate(base, { labRanges: { mcv: [83, 101] } });
  ok('MCV 81: normocytic with fallback 80, microcytic with lab lower limit 83', !r1.flags.microcytic && r2.flags.microcytic);
  const r3 = E.evaluate(base, { labRanges: { rethe: [30.0, 37.0] } });
  ok('Ret-He 29: not low with fallback 28, low with lab lower limit 30', !r1.flags.retheLow && r3.flags.retheLow && r3.pattern.id === 'nonregen_iron_restricted');
  ok('explanation names the lab limit', r3.pattern.explanation.includes("your lab's lower limit 30"));
}
{
  const child = { group: 'child', hb: 9.0, hct: 27, mcv: 80, retic: 0.2, rbc: 3.4, wbc: 4.5, plt: 140 };
  const r1 = E.evaluate(child);
  const r2 = E.evaluate(child, { labRanges: { wbc: [5.0, 14.5], plt: [150, 450] } });
  ok('child WBC 4.5: not low on adult fallback, low on pediatric lab range', !r1.flags.leukopenia && r2.flags.leukopenia);
  ok('... pancytopenia with lab ranges', r2.flags.cytopenia === 'pancytopenia', r2.flags.cytopenia);
}
// 3. Guards
{
  const cold = E.evaluate({ group: 'female', hb: 9.5, hct: 19.0, mcv: 118, retic: 6.5, rbc: 1.6 });
  ok('implied MCHC 50 -> interpretation withheld, no pitfalls', cold.pattern.id === 'withheld_preanalytical' && cold.pitfalls.length === 0);
  const inf = E.evaluate({ group: 'infant', hb: 10, hct: 30, mcv: 90, retic: 1 });
  ok('infant -> withheld', inf.valid === false && inf.pattern.id === 'withheld_unsupported_group');
  const miss = E.evaluate({ group: 'male', hb: 10, hct: 30, mcv: 90 });
  ok('missing retic -> missing_core', miss.status === 'missing_core' && miss.validation.missing.includes('retic'));
  const bad = E.evaluate({ group: 'male', hb: 40, hct: 30, mcv: 90, retic: 1 });
  ok('Hb 40 -> out_of_bounds', bad.status === 'out_of_bounds');
}
// 4. Continuity at old band edge
{
  const a = E.evaluate({ group: 'male', hb: 13.3, hct: 40.0, mcv: 90, retic: 2.5 }).metrics.rpi;
  const b = E.evaluate({ group: 'male', hb: 13.3, hct: 39.9, mcv: 90, retic: 2.5 }).metrics.rpi;
  ok('Hct 40.0 vs 39.9: RPI changes by < 0.02', Math.abs(a - b) < 0.02, a.toFixed(2) + ' vs ' + b.toFixed(2));
}
// 5. Published test vectors
const vec = JSON.parse(fs.readFileSync(new URL('./test-vectors.json', import.meta.url)));
let vp = 0;
for (const v of vec.vectors) {
  const r = E.evaluate(v.input, v.options || {});
  const e = v.expected, errs = [];
  if (r.status !== e.status) errs.push(`status ${r.status}`);
  if (e.pattern && r.pattern && r.pattern.id !== e.pattern) errs.push(`pattern ${r.pattern.id}`);
  if (e.severity && r.severity.id !== e.severity) errs.push(`severity ${r.severity.id}`);
  if (e.rpi !== undefined && r.metrics.rpi.toFixed(2) !== e.rpi) errs.push(`rpi ${r.metrics.rpi.toFixed(2)}`);
  if (e.arc !== undefined && r.metrics.arc.toFixed(1) !== e.arc) errs.push(`arc ${r.metrics.arc.toFixed(1)}`);
  if (e.pitfalls && r.pitfalls.map(p => p.id).sort().join(',') !== e.pitfalls.slice().sort().join(',')) errs.push(`pitfalls ${r.pitfalls.map(p => p.id)}`);
  if (errs.length) ok(`vector ${v.id}`, false, errs.join('; ')); else vp++;
}
ok(`all ${vec.vectors.length} test vectors`, vp === vec.vectors.length, `${vp} passed`);

results.forEach(r => console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.name}${r.extra ? '  [' + r.extra + ']' : ''}`));
const n = results.filter(r => r.pass).length;
console.log(`${n}/${results.length} passed`);
process.exit(n === results.length ? 0 : 1);
