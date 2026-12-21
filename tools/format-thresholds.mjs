// Re-formats engine/thresholds.json in the compact, review-friendly layout (short arrays and objects on one line).
//   node tools/format-thresholds.mjs
// Changes layout only; the content (and so the engine behaviour) is unchanged. The build fingerprint still changes,
// because the page embeds the minified JSON, not this layout — re-run the build either way.
import fs from 'node:fs';
const file = new URL('../engine/thresholds.json', import.meta.url);
const data = JSON.parse(fs.readFileSync(file, 'utf8'));
let s = JSON.stringify(data, null, 2);
const scalar = '(?:-?[\\d.]+(?:e-?\\d+)?|null|true|false|"[^"\\n]*")';
s = s.replace(new RegExp(`\\[\\s*(${scalar}(?:,\\s*${scalar})*)\\s*\\]`, 'g'), (m, inner) => '[' + inner.replace(/\s*,\s*/g, ', ') + ']');
s = s.replace(/\[\s*((?:\[[^[\]\n]*\],?\s*)+)\]/g, (m, inner) => '[' + inner.trim().replace(/\],\s*\[/g, '], [') + ']');
s = s.replace(/\{[^{}[\]]*\}/g, m => { const one = m.replace(/\s*\n\s*/g, ' '); return one.length <= 320 ? one : m; });
if (JSON.stringify(JSON.parse(s)) !== JSON.stringify(data)) throw new Error('formatting changed the content');
fs.writeFileSync(file, s + '\n');
console.log('formatted engine/thresholds.json');
