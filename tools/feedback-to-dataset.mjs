// Turns an admin feedback export (JSONL) into a labelled dataset and an agreement report.
//   node tools/feedback-to-dataset.mjs retic-feedback-<date>.jsonl [out-prefix]
// Writes <out-prefix>.dataset.csv (one row per case: inputs, ranges, engine outputs re-calculated with THIS engine
// version, and the clinician label) and <out-prefix>.report.txt (agreement per pattern, confusion pairs).
// Label rule: label_pattern = the tool's pattern if the clinician agreed, else the clinician's suggested pattern.
// Rows without a usable label (disagree with no suggestion, or "other") keep label_pattern empty.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const E = require('../engine/retic-engine.js');
const T = JSON.parse(fs.readFileSync(new URL('../engine/thresholds.json', import.meta.url)));
E.setDefaultThresholds(T);

const [inFile, prefix = inFile ? inFile.replace(/\.jsonl$/, '') : ''] = process.argv.slice(2);
if (!inFile) { console.error('usage: node tools/feedback-to-dataset.mjs export.jsonl [out-prefix]'); process.exit(2); }
const recs = fs.readFileSync(inFile, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter(r => r.schema === 'retic-feedback-export/1' && r.status === 'received');
const V = ['hb', 'hct', 'mcv', 'retic', 'rbc', 'rethe', 'irf', 'wbc', 'plt', 'rdw'];
const P = Object.keys(T.parameters);
const cell = v => { if (v === null || v === undefined) return ''; let s = String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
const cols = ['id', 'receivedAt', 'buildCurrent', 'group', ...V, ...P.flatMap(k => [k + '_lo', k + '_hi', k + '_lab']), 'anemiaDefinition', 'crcMode', 'analyzer',
  'engine_version', 'pattern_now', 'pattern_at_receipt', 'severity_now', 'rpi', 'crc', 'arc', 'mentzer', 'sehgal', 'anemic', 'microcytic', 'macrocytic', 'retheLow', 'irfHigh', 'rdwHigh', 'cytopenia',
  'clinician_agrees', 'suggested_pattern', 'label_pattern', 'final_diagnosis', 'confirmed_by', 'reviewer_role', 'reviewer_country',
  'input_method', 'read_from_report', 'corrected_by_clinician', 'units_inferred'];
const out = [cols.join(',')];
const stats = {}, confusion = {};
let changed = 0;
for (const r of recs) {
  const now = E.evaluate({ group: r.case.group, ...r.case.values }, { labRanges: r.case.labRanges, ...r.case.options });
  if (!now.valid) continue;
  const atReceipt = r.tool.serverPatternId;
  if (atReceipt !== now.pattern.id) changed++;
  const label = r.label.clinicianAgrees ? atReceipt : (r.label.suggestedPatternId && r.label.suggestedPatternId !== 'other' ? r.label.suggestedPatternId : '');
  const s = (stats[atReceipt] = stats[atReceipt] || { total: 0, agree: 0 }); s.total++; if (r.label.clinicianAgrees) s.agree++;
  if (!r.label.clinicianAgrees && label) { const k = atReceipt + ' -> ' + label; confusion[k] = (confusion[k] || 0) + 1; }
  const m = now.metrics, f = now.flags;
  out.push([r.id, r.receivedAt, r.build.current ? 1 : 0, r.case.group, ...V.map(k => r.case.values[k]),
    ...P.flatMap(k => [now.ranges[k].lo, now.ranges[k].hi, now.ranges[k].loSource === 'lab' || now.ranges[k].hiSource === 'lab' ? 1 : 0]),
    r.case.options.anemiaDefinition, r.case.options.crcMode, r.case.analyzer, now.engineVersion, now.pattern.id, atReceipt, now.severity.id,
    m.rpi, m.crc, m.arc, m.mentzer, m.sehgal, +f.anemic, +f.microcytic, +f.macrocytic, +f.retheLow, +f.irfHigh, +f.rdwHigh, f.cytopenia,
    r.label.clinicianAgrees ? 1 : 0, r.label.suggestedPatternId, label, r.label.finalDiagnosis, r.label.confirmedBy, r.reviewer.role, r.reviewer.country,
    (r.case.input || {}).method || 'manual', ((r.case.input || {}).extracted || []).join(' '), ((r.case.input || {}).corrected || []).join(' '), ((r.case.input || {}).inferredUnits || []).join(' ')].map(cell).join(','));
}
fs.writeFileSync(prefix + '.dataset.csv', out.join('\r\n') + '\r\n');
const rep = [`Feedback records: ${recs.length} · rows written: ${out.length - 1} · pattern changed since receipt (rules updated): ${changed}`, '', 'Agreement by pattern at receipt:'];
Object.entries(stats).sort((a, b) => b[1].total - a[1].total).forEach(([k, s]) => rep.push(`  ${k.padEnd(28)} ${String(s.agree).padStart(4)}/${String(s.total).padEnd(4)} ${(100 * s.agree / s.total).toFixed(0)}%`));
rep.push('', 'Disagreements (tool -> clinician):');
Object.entries(confusion).sort((a, b) => b[1] - a[1]).forEach(([k, n]) => rep.push(`  ${String(n).padStart(4)}  ${k}`));
fs.writeFileSync(prefix + '.report.txt', rep.join('\n') + '\n');
console.log(rep.join('\n'));
