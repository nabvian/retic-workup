// Report reader and unit tests. Run: node tests/report-parser.test.mjs
// All reports in tests/fixtures/reports are synthetic.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const R = require('../extract/report-parser.js');
const U = require('../engine/units.js');
const E = require('../engine/retic-engine.js');
E.setDefaultThresholds(JSON.parse(fs.readFileSync(new URL('../engine/thresholds.json', import.meta.url))));
const fx = f => fs.readFileSync(new URL('./fixtures/reports/' + f, import.meta.url), 'utf8');
const results = [];
const ok = (n, c, x = '') => results.push({ n, c: !!c, x });
const near = (a, b, e = 1e-6) => a !== null && a !== undefined && Math.abs(a - b) < e;
const c = (r, p) => r.items[p] ? r.items[p].canonical : {};

// ---- units
ok('units: lakhs/cumm platelets x100', near(U.toCanonical('plt', 1.5, U.find('plt', 'lakhs/cumm').id), 150));
ok('units: /cumm WBC /1000', near(U.toCanonical('wbc', 6500, U.find('wbc', 'cells/cumm').id), 6.5));
ok('units: g/L Hb /10, L/L Hct x100, fmol Ret-He', near(U.toCanonical('hb', 88, 'g/L'), 8.8) && near(U.toCanonical('hct', 0.26, 'L/L'), 26) && near(U.toCanonical('rethe', 1.272, 'fmol'), 20.4963, 1e-3));
ok('units: superscript and HL7 spellings', U.find('wbc', 'x10⁹/L').id === 'x10^9/L' && U.find('rbc', '10*6/uL').id === 'x10^6/uL' && U.find('rbc', 'x10E6/uL').id === 'x10^6/uL');
ok('units: round trip', near(U.fromCanonical('plt', U.toCanonical('plt', 2.3, 'lakh/uL'), 'lakh/uL'), 2.3));
ok('numbers: Indian and Western grouping, decimal comma', U.parseNumber('1,50,000') === 150000 && U.parseNumber('150,000') === 150000 && U.parseNumber('8,8') === 8.8);

// ---- Indian text report
let r = R.parse(fx('india-cbc.txt'));
ok('India: all 12 values read', Object.keys(r.items).length === 12, Object.keys(r.items).join(','));
ok('India: Hb gm/dl and its range', near(c(r, 'hb').value, 8.8) && near(c(r, 'hb').lo, 12) && near(c(r, 'hb').hi, 15));
ok('India: platelets 1.5 lakhs/cumm -> 150 x10^9/L, range 150-410', near(c(r, 'plt').value, 150) && near(c(r, 'plt').lo, 150) && near(c(r, 'plt').hi, 410));
ok('India: TLC 6500 /cumm -> 6.5, range 4-10', near(c(r, 'wbc').value, 6.5) && near(c(r, 'wbc').hi, 10));
ok('India: RDW-SD and HbA2 ignored, MCH not taken as MCHC', near(c(r, 'rdw').value, 17.8) && near(c(r, 'mchc').value, 33.8) && near(c(r, 'mch').value, 24.4) && near(c(r, 'hb').value, 8.8));
ok('India: report units kept for display', r.items.plt.unit === 'lakh/uL' && r.items.wbc.unit === '/uL');
ok('India: group adult female from "34 Y / F"', r.patient.group === 'female' && r.patient.ageMonths === 408);
ok('India: no name, lab number or doctor in the result', !JSON.stringify({ items: r.items, patient: r.patient }).match(/TEST PATIENT|Dr\. Demo|000000/));
ok('India: consistent report -> no consistency warnings', r.checks.length === 0, JSON.stringify(r.checks));

// ---- SI report
r = R.parse(fx('si-europe.txt'));
ok('SI: Hb 88 g/L -> 8.8, range 13-17', near(c(r, 'hb').value, 8.8) && near(c(r, 'hb').lo, 13));
ok('SI: Hct 0.26 L/L -> 26 %, range 40-50', near(c(r, 'hct').value, 26) && near(c(r, 'hct').lo, 40) && near(c(r, 'hct').hi, 50));
ok('SI: Ret-He 1.27 fmol -> 20.5 pg', near(c(r, 'rethe').value, 20.46, 0.01));
ok('SI: decimal comma 2,2 %', near(c(r, 'retic').value, 2.2) && near(c(r, 'retic').lo, 0.5));
ok('SI: male from "Sex: M", 67 y', r.patient.group === 'male');

// ---- US report
r = R.parse(fx('us-cbc.txt'));
ok('US: x10E3/uL and x10E6/uL', near(c(r, 'wbc').value, 6.5) && near(c(r, 'rbc').value, 3.61) && near(c(r, 'arc').value, 79.4));
ok('US: range before unit "12.0-15.5 g/dL"', near(c(r, 'hb').lo, 12) && near(c(r, 'hb').hi, 15.5) && r.items.hb.unit === 'g/dL');

// ---- structured
r = R.parse(fx('oru.hl7'));
ok('HL7: kind, 9 values, Ret-He by name when LOINC unknown', r.kind === 'hl7' && Object.keys(r.items).length === 9 && near(c(r, 'rethe').value, 20.5));
ok('HL7: group from PID sex + DOB vs observation date (34 y female)', r.patient.group === 'female' && r.patient.ageMonths === 417, String(r.patient.ageMonths));
r = R.parse(fx('bundle.fhir.json'));
ok('FHIR: g/L and L/L converted, child group from birthDate', r.kind === 'fhir' && near(c(r, 'hb').value, 9.6) && near(c(r, 'hct').value, 29.4) && near(c(r, 'hct').lo, 35) && r.patient.group === 'child');
r = R.parse(fx('lab-export.csv'));
ok('CSV: quoted Indian-grouped platelets 1,50,000 /cumm -> 150', r.kind === 'csv' && near(c(r, 'plt').value, 150) && near(c(r, 'plt').hi, 410));

// ---- missing units: inferred, flagged for review
r = R.parse(fx('peds-noUnits.txt'));
ok('No units: platelets 210000 -> 210, WBC 9800 -> 9.8, inferred', near(c(r, 'plt').value, 210) && near(c(r, 'wbc').value, 9.8) && r.items.plt.unitSource === 'inferred');
ok('No units: several values on one line', near(c(r, 'hb').value, 9.6) && near(c(r, 'hct').value, 29.4) && near(c(r, 'mcv').value, 70) && near(c(r, 'rbc').value, 4.2));
ok('No units: never high confidence', Object.values(r.items).every(i => i.confidence !== 'high'));
ok('No units: child 3 y -> 24-59 months group', r.patient.group === 'peds2459');

// ---- edge cases
r = R.parse('Hb 88 gm/dl 12-15\nPCV 26 %');
ok('unit says g/dL but value fits g/L -> read as g/L, low confidence', near(c(r, 'hb').value, 8.8) && r.items.hb.confidence === 'low' && r.items.hb.unitSource === 'inferred');
r = R.parse('Haemoglobin 8.8 g/dL  12-15\nHaematocrit 35 %\nMCV 72 fL\nRetic 2.2 %\nMCHC 33.8 g/dL');
ok('consistency check: Hb/Hct does not match reported MCHC', r.checks.some(x => /MCHC/.test(x.text)));
r = R.parse('Haemoglobin 8.B g/dl\nMCV 7O.5 fL', { method: 'image' });
ok('OCR fix: 7O.5 -> 70.5 (letter O)', near(c(r, 'mcv').value, 70.5));
r = R.parse('Hemoglobin electrophoresis: HbA 96%, HbA2 3.1%, HbF 0.9%\nHemoglobin 10.2 g/dL');
ok('electrophoresis lines not read as Hb', near(c(r, 'hb').value, 10.2));
r = R.parse('Reticulocyte Production Index 0.65\nCorrected reticulocyte count 1.3 %\nReticulocyte count 2.2 %');
ok('RPI and corrected count not read as retic %', near(c(r, 'retic').value, 2.2));
r = R.parse('nRBC 0.0 /100 WBC\nRBC 4.1 x10^12/L');
ok('nRBC not read as RBC', near(c(r, 'rbc').value, 4.1));
r = R.parse('Mean Platelet Volume 9.8 fL\nPlatelet count 250 x10^9/L');
ok('MPV not read as platelets', near(c(r, 'plt').value, 250));
r = R.parse('Gender: F Age: 26 years. G2P1, 22 weeks gestation\nHb 10.1 g/dL');
ok('pregnancy mentioned -> note asks for trimester', r.patient.pregnancy && /trimester/.test(r.patient.groupNote));

// ---- OCR: decimal points lost by text recognition are repaired from the reference range, and flagged
r = R.parse('Haemoglobin (Hb) 88 L 120 - 150\nTotal RBC Count 361 L 3.8 - 4.8\nPlatelet Count 15 lakhs 15 - 4.1\nReticulocyte Count 22 % 5 - 25\nRDW-CV 178 H % 116 - 14\nMCH 204 pg 27 - 32', { method: 'image' });
ok('OCR: Hb 88 / 120-150 -> 8.8 g/dL, 12-15', near(c(r, 'hb').value, 8.8) && near(c(r, 'hb').lo, 12) && near(c(r, 'hb').hi, 15));
ok('OCR: RBC 361 -> 3.61', near(c(r, 'rbc').value, 3.61));
ok('OCR: platelets 15 lakhs, range 15-4.1 -> 1.5 lakhs = 150', near(c(r, 'plt').value, 150) && near(c(r, 'plt').lo, 150));
ok('OCR: retic 22 %, range 5-25 -> 2.2 %, 0.5-2.5', near(c(r, 'retic').value, 2.2) && near(c(r, 'retic').lo, 0.5) && near(c(r, 'retic').hi, 2.5));
ok('OCR: every repaired value is low confidence with a note', ['hb', 'rbc', 'plt', 'retic', 'rdw'].every(p => r.items[p].confidence === 'low' && r.items[p].notes.some(n => /decimal point/.test(n))));
r = R.parse('Platelet count 1200 x10^9/L 150 - 410\nReticulocyte 0.2 % 0.5 - 2.5\nHb 4.1 g/dL 12-15', { method: 'image' });
ok('OCR: genuine extremes are not changed (plt 1200, retic 0.2, Hb 4.1)', near(c(r, 'plt').value, 1200) && near(c(r, 'retic').value, 0.2) && near(c(r, 'hb').value, 4.1));
r = R.parse('Haemoglobin 88 g/L 120 - 150', { method: 'text' });
ok('typed text is never "repaired": 88 g/L stays 8.8 g/dL by unit', near(c(r, 'hb').value, 8.8) && !r.items.hb.notes.some(n => /decimal point/.test(n)));

// ---- end to end: report -> engine gives the same result as typed values
r = R.parse(fx('india-cbc.txt'));
const input = { group: r.patient.group }, labRanges = {};
for (const p of R.ENGINE_PARAMS) if (r.items[p]) { input[p] = r.items[p].canonical.value; labRanges[p] = [r.items[p].canonical.lo, r.items[p].canonical.hi]; }
const e1 = E.evaluate(input, { labRanges });
const e2 = E.evaluate({ group: 'female', hb: 8.8, hct: 26, mcv: 72, retic: 2.2, rbc: 3.61, rethe: 20.5, irf: 10.5, rdw: 17.8, wbc: 6.5, plt: 150 },
  { labRanges: { hb: [12, 15], hct: [36, 46], mcv: [83, 101], rbc: [3.8, 4.8], retic: [0.5, 2.5], rethe: [28, 36], irf: [2.3, 13.4], rdw: [11.6, 14], wbc: [4, 10], plt: [150, 410] } });
ok('report -> engine equals typed values with the same lab ranges', e1.pattern.id === e2.pattern.id && near(e1.metrics.rpi, e2.metrics.rpi) && e1.rangesFromFallback.join() === e2.rangesFromFallback.join(), e1.pattern.id);
ok('report ranges replace fallbacks (only ARC fallback left)', e1.rangesFromFallback.every(k => k.startsWith('arc.')), e1.rangesFromFallback.join());

results.forEach(x => console.log(`${x.c ? 'PASS' : 'FAIL'}  ${x.n}${x.x && !x.c ? '  [' + x.x + ']' : ''}`));
const n = results.filter(x => x.c).length; console.log(`${n}/${results.length} passed`); process.exit(n === results.length ? 0 : 1);
