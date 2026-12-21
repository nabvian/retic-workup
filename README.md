# Reticulocyte & Anemia Workup

I built this tool for clinicians and lab physicians who read reticulocyte counts every day. Load a lab report, check the values it reads, and it gives you:

- the corrected reticulocyte count, RPI and absolute reticulocyte count (ARC)
- Mentzer and Sehgal indices
- the WHO 2024 anemia grade
- the pattern the numbers fit, and the tests usually done next

It is free and open source.

**It is an educational calculation aid for licensed clinicians. It does not make a diagnosis, and it is not clinically validated yet.** Please read [INTENDED_USE.md](INTENDED_USE.md).

— Navian, DAS Holding

## Use it

- **Online:** <https://nabvian.github.io/retic-workup/>
- **Offline:** download [`dist/index.html`](dist/index.html) and open it in any current browser.

The calculation runs in your browser. Nothing leaves the page unless you press **Send feedback**.

## Load a lab report instead of typing

Drop one or more reports on the page, or choose them with **Choose files**:

| Format | How it is read |
|---|---|
| PDF with text | the text layer |
| Scanned PDF or photo (JPG, PNG) | text recognition (OCR) in the browser |
| Text, CSV | line by line; columns found from the header |
| HL7 v2 (ORU OBX) | by LOINC code, then by test name |
| FHIR JSON (Observation, Bundle) | by LOINC code, then by test name |

You can also paste text copied from a PDF, your LIS or an email.

The page finds Hb, Hct/PCV, MCV, RBC, reticulocytes, ARC, Ret-He, IRF, RDW-CV, WBC/TLC and platelets, each with **its own unit and reference range**. It ignores names, IDs and dates. It reads only sex and age, to suggest the patient group.

Nothing is calculated until you have checked the values. The review table shows, for each value:

- what was read ("as reported"),
- what the calculation will use ("used"),
- how sure the reader is,
- the line it came from on the report.

For photos and scans, OCR can miss decimal points (3.61 read as 361). The page repairs those from the report's own reference range and marks them, and it asks you to tick every value before it calculates. Cross-checks between values (MCHC from Hb and Hct, Hct from RBC × MCV, MCH, ARC) catch most misread digits.

Several reports at once: each becomes a case in the bar at the top, and **Batch summary** shows all results in one table that you can download as CSV.

PDFs and photos need the page to be opened from a web address (the hosted page, or `python -m http.server` in the `dist` folder). Browsers block the PDF and OCR readers for a file opened directly from disk. Text, CSV, HL7 and FHIR work everywhere.

## Units: report units in, tool units for the calculation

Labs print results in different units. The table shows each value and range **in the report's unit**, so you can compare it with the paper line by line. You can change the unit of any row. Before calculating, every value and range is converted to one unit per test:

| Test | Tool unit | Report units it accepts |
|---|---|---|
| Hb | g/dL | g/dL, gm%, g/L, mmol/L |
| Hct | % | %, L/L |
| MCV | fL | fL, cu microns, µm³ |
| RBC | ×10⁶/µL | ×10⁶/µL, million/cumm, ×10¹²/L, /cumm |
| Reticulocytes | % | %, ‰, fraction |
| ARC | ×10⁹/L | ×10⁹/L, ×10³/µL, ×10⁶/µL, /cumm |
| Ret-He | pg | pg, fmol |
| IRF, RDW-CV | % | %, fraction |
| WBC | ×10⁹/L | ×10⁹/L, ×10³/µL, K/µL, /cumm |
| Platelets | ×10⁹/L | ×10⁹/L, ×10³/µL, lakhs/cumm, ×10⁴/µL, /cumm |

The conversion factors are in [`engine/units.js`](engine/units.js). When a report shows no unit, the page guesses from the size of the number, says so, and marks the value for checking.

## Your lab's reference ranges come first

Every in-range or out-of-range decision uses the lab's own reference interval:

- anemia (by default)
- microcytosis and macrocytosis
- Ret-He, IRF and RDW-CV
- ARC, WBC and platelets
- the RBC upper limit

The page takes the interval from the report when the report prints one. Otherwise it uses your saved lab profile, and only then a generic fallback. Each row is tagged **Report**, **Your lab** or **Fallback**, and every result lists the fallbacks it used.

- **Save ranges to lab profile** keeps them in your browser, per patient group for Hb, Hct, RBC, MCV, WBC and platelets.
- **Edit → Export JSON / Import JSON** shares a lab profile with colleagues.
- Anemia uses your lab's Hb lower limit by default. Switch to the WHO 2024 cutoff to compare; the page tells you when the two disagree.

## What it calculates

| Output | Formula | Source |
|---|---|---|
| Corrected reticulocytes (CRC) | retic % × Hct / 45 (or the group's normal Hct) | Hillman 1969 |
| Maturation time | 1.0 + 0.05 × (45 − Hct), kept between 1.0 and 2.5 days | Hillman 1969 |
| RPI | CRC / maturation time | Hillman 1969 |
| ARC | retic % / 100 × RBC × 1000 (×10⁹/L) | — |
| Implied MCHC check | Hb / Hct × 100; outside 26.5–37.5 g/dL I withhold the interpretation | Zandecki 2007 |
| Mentzer / Sehgal | MCV / RBC (< 13), MCV² / RBC (< 972) | Mentzer 1973, Sehgal 2015 |
| Anemia and severity | your lab's lower limit, or WHO 2024 Table 3 by group | WHO 2024 |

All the rules, in the order they run, are in [METHODS.md](METHODS.md). Every citation, and what I checked about it, is in [SOURCES.md](SOURCES.md). Every number sits in one file, [`engine/thresholds.json`](engine/thresholds.json), and each one is labelled as a published definition, part of a published method, my own convention (open for review), or a plausibility check.

## Feedback

The feedback box at the bottom of the page is optional. If you press **Send**, it sends to DAS Holding:

- the values, ranges and result shown on the page;
- your verdict;
- how the values got there (typed or read from a report, and which ones you corrected).

It never sends the report itself, its file name or its text. DAS Holding may use this feedback to improve this tool **and in its other products, including commercial ones**. Please read the [feedback terms](FEEDBACK_TERMS.md) and [privacy notice](PRIVACY.md) before sending. Never include patient identifiers; the page and the server both block the common ones.

If you would rather report a wrong result in public, open a **Clinical disagreement** issue.

## Validation status

I test the engine at formula level:

- 27 published test vectors ([tests/test-vectors.json](tests/test-vectors.json));
- unit tests for lab ranges;
- a 6,009-case parity check against v0.1.0;
- 47 report-reader tests on synthetic reports in Indian, US and SI formats, HL7, FHIR, CSV and OCR text.

That is not clinical validation. There is no accuracy or outcome data for the pattern classifier yet. I am collecting feedback through the page to run a retrospective validation study.

## For developers

```
engine/        retic-engine.js, units.js and thresholds.json (pure functions: browser, Node, Worker)
extract/       report-parser.js: text, CSV, HL7, FHIR -> values, units, ranges
calculator/    page source and build.mjs -> dist/
dist/          built calculator, sign-off page, terms, BUILD_HASH (committed); vendor/ = PDF and OCR readers (built, not committed)
tests/         engine, vectors, parity, report reader, page and report-flow tests; fixtures/reports = synthetic reports
server/        optional Cloudflare Worker: clinician sign-off registry, feedback API, admin page
scripts/       release check, audit anchoring, key generation (GitHub Actions)
tools/         test-vector generator, thresholds formatter, feedback export -> dataset
docs/          deployment, feedback data format, history
```

```sh
npm install          # jsdom for the page tests; pdf.js and Tesseract for dist/vendor
npm test             # builds dist/, runs engine, parity, reader, page and report-flow tests
cd server && npm test   # Worker tests (sign-off + feedback)
```

Using the engine directly:

```js
const RetEngine = require('./engine/retic-engine.js');
RetEngine.setDefaultThresholds(require('./engine/thresholds.json'));
const r = RetEngine.evaluate(
  { group: 'female', hb: 8.8, hct: 26, mcv: 72, retic: 2.2, rbc: 4.1, rethe: 20.5 },
  { labRanges: { hb: [12.0, 15.5], mcv: [80, 100], rethe: [28, 36] } }
);
r.pattern.id;         // 'nonregen_iron_restricted'
r.metrics.rpi;        // 0.6519...
r.rangesFromFallback; // the ranges that did not come from labRanges
```

Reading a report:

```js
const RetReport = require('./extract/report-parser.js');
const rep = RetReport.parse(text);   // text, CSV, HL7 or FHIR, detected automatically
rep.items.plt;  // { value: 1.5, unit: 'lakh/uL', lo: 1.5, hi: 4.1, canonical: { value: 150, lo: 150, hi: 410 }, line, confidence, notes }
```

If you port the engine to another language, make [tests/test-vectors.json](tests/test-vectors.json) pass.

**Build fingerprint.** Sign-offs and feedback are tied to the SHA-256 of the page's engine script: thresholds, units and engine. It is shown in the page footer and in `dist/BUILD_HASH`. Any change to a rule, number or conversion factor gives a new fingerprint.

Deploying the page and the optional server: [docs/DEPLOY.md](docs/DEPLOY.md). Feedback data format and export: [docs/FEEDBACK_DATA.md](docs/FEEDBACK_DATA.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). A change to a clinical rule, number or unit needs a clinical reviewer, updated test vectors and a CHANGELOG entry.

## Licence and citation

Code and documentation: [Apache License 2.0](LICENSE), © 2026 DAS Holding. The PDF reader (pdf.js) and OCR (Tesseract.js) in `dist/vendor/` are Apache-2.0 too. Feedback sent through the page is not covered by this licence and is not published. Citation metadata: [CITATION.cff](CITATION.cff).
