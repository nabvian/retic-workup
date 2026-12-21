// Builds the single-file calculator (works offline, from file:// too) into dist/.
//   node calculator/build.mjs
// Output: dist/index.html, dist/signoff.html, dist/FEEDBACK_TERMS.html, dist/PRIVACY.html, dist/BUILD_HASH
// The build fingerprint is the SHA-256 of the <script id="engine-script"> text (thresholds + engine).
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const rd = p => fs.readFileSync(path.join(root, p), 'utf8');
const pkg = JSON.parse(rd('package.json'));
const VERSION = pkg.version;

const thresholds = JSON.parse(rd('engine/thresholds.json'));
const engineScript =
  '\n/* thresholds.json v' + thresholds.version + ' */\nwindow.RET_THRESHOLDS = ' + JSON.stringify(thresholds) + ';\n' +
  "window.RET_APP_VERSION = '" + VERSION + "';\n" +
  rd('engine/units.js') + '\n' +
  rd('engine/retic-engine.js') +
  '\nRetEngine.setDefaultThresholds(window.RET_THRESHOLDS);\n';
const extractScript = '\n' + rd('extract/report-parser.js') + '\n';
if (extractScript.includes('</script')) throw new Error('extract text contains </script');
if (engineScript.includes('</script')) throw new Error('engine text contains </script');
const hash = crypto.createHash('sha256').update(engineScript.replace(/\r\n/g, '\n')).digest('hex');

function fill(tpl, map) {
  let out = tpl;
  for (const [k, v] of Object.entries(map)) out = out.split(k).join(v);
  return out;
}
const dist = path.join(root, 'dist');
fs.mkdirSync(dist, { recursive: true });

const page = fill(rd('calculator/src/index.html'), {
  '/*__STYLES__*/': rd('calculator/src/styles.css'),
  '/*__ENGINE__*/': engineScript,
  '/*__EXTRACT__*/': extractScript,
  '/*__APP__*/': rd('calculator/src/app.js'),
  '__VERSION__': VERSION
});
fs.writeFileSync(path.join(dist, 'index.html'), page);

const signoff = fill(rd('calculator/src/signoff.html'), {
  '/*__STYLES__*/': rd('calculator/src/styles.css'),
  '__BUILD_HASH__': hash,
  '__VERSION__': VERSION
});
fs.writeFileSync(path.join(dist, 'signoff.html'), signoff);

// Minimal Markdown -> HTML for the terms and privacy notice (headings, lists, paragraphs, bold, links, code).
function md(src, title) {
  const esc = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/`(.+?)`/g, '<code>$1</code>')
    .replace(/\[(.+?)\]\((https?:[^)\s]+|[A-Za-z0-9_./#-]+)\)/g, (m, t, u) => `<a href="${u.replace(/\.md$/, '.html')}">${t}</a>`);
  const out = []; let list = null, para = [];
  const flush = () => { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } if (list) { out.push(`</${list}>`); list = null; } };
  for (const line of src.split('\n')) {
    let m;
    if (/^\s*\|/.test(line)) {
      if (/^\s*\|[\s|:-]+\|\s*$/.test(line)) continue;
      const cells = line.trim().replace(/^\||\|$/g, '').split('|').map(c => inline(c.trim()));
      if (list !== 'table') { flush(); out.push('<table border="1" cellpadding="6" style="border-collapse:collapse">'); list = 'table'; out.push('<tr>' + cells.map(c => `<th>${c}</th>`).join('') + '</tr>'); }
      else out.push('<tr>' + cells.map(c => `<td>${c}</td>`).join('') + '</tr>');
      continue;
    }
    if ((m = line.match(/^(#{1,3})\s+(.*)/))) { flush(); out.push(`<h${m[1].length}>${inline(m[2])}</h${m[1].length}>`); }
    else if ((m = line.match(/^\s*[-*]\s+(.*)/)) || (m = line.match(/^\s*\d+\.\s+(.*)/))) {
      const kind = /^\s*\d+\./.test(line) ? 'ol' : 'ul';
      if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; }
      if (list !== kind) { if (list) out.push(`</${list}>`); out.push(`<${kind}>`); list = kind; }
      out.push('<li>' + inline(m[1]) + '</li>');
    } else if (!line.trim()) flush();
    else { if (list) { out.push(`</${list}>`); list = null; } para.push(line.trim()); }
  }
  flush();
  return `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${esc(title)}</title>
<style>body{font-family:"Public Sans",system-ui,sans-serif;max-width:760px;margin:30px auto;padding:0 18px;color:#1d2433;line-height:1.55}h1,h2,h3{color:#0e2546}a{color:#0c6b5d}code{background:#f3f4f7;padding:1px 4px;border-radius:4px}</style></head><body>${out.join('\n')}</body></html>`;
}
fs.writeFileSync(path.join(dist, 'FEEDBACK_TERMS.html'), md(rd('FEEDBACK_TERMS.md'), 'Feedback terms — Reticulocyte & Anemia Workup'));
fs.writeFileSync(path.join(dist, 'PRIVACY.html'), md(rd('PRIVACY.md'), 'Privacy notice — Reticulocyte & Anemia Workup'));
fs.writeFileSync(path.join(dist, 'BUILD_HASH'), hash + '\n');

// Readers for PDFs and photos, copied from node_modules (npm install). Loaded by the page only when a PDF or photo is
// opened, from the same site: no CDN. Not committed to git (dist/vendor is rebuilt by CI).
const V = [
  ['node_modules/pdfjs-dist/build/pdf.min.mjs', 'pdfjs/pdf.min.mjs'], ['node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'pdfjs/pdf.worker.min.mjs'],
  ['node_modules/pdfjs-dist/LICENSE', 'pdfjs/LICENSE'],
  ['node_modules/tesseract.js/dist/tesseract.min.js', 'tesseract/tesseract.min.js'], ['node_modules/tesseract.js/dist/worker.min.js', 'tesseract/worker.min.js'],
  ['node_modules/tesseract.js/LICENSE.md', 'tesseract/LICENSE'],
  ['node_modules/tesseract.js-core/tesseract-core-simd-lstm.wasm.js', 'tesseract/core/tesseract-core-simd-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/tesseract-core-lstm.wasm.js', 'tesseract/core/tesseract-core-lstm.wasm.js'],
  ['node_modules/tesseract.js-core/LICENSE', 'tesseract/core/LICENSE'],
  ['node_modules/@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz', 'tesseract/lang/eng.traineddata.gz']
];
const missing = V.filter(([src]) => !fs.existsSync(path.join(root, src)));
if (missing.length) console.warn('vendor readers not copied (run npm install): ' + missing.map(m => m[0]).join(', ') + '. PDF and photo reading will not work.');
else {
  for (const [src, dst] of V) { const d = path.join(dist, 'vendor', dst); fs.mkdirSync(path.dirname(d), { recursive: true }); fs.copyFileSync(path.join(root, src), d); }
  console.log('copied PDF and OCR readers to dist/vendor/');
}
console.log(`built dist/ (v${VERSION}) fingerprint ${hash}`);
