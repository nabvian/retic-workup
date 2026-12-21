# Changelog

## 1.0.0 — 2026-12-20

First open-source release. I renamed it from "Reticulocyte CDS" to **Reticulocyte & Anemia Workup**.

### Lab reports

- Drop or choose one or many reports: PDF (text or scanned), photo, text, CSV, HL7 v2 or FHIR JSON. You can also paste text. Everything is read in the browser.
- Each value is read with **its own unit and reference range** and shown in the report's unit, then converted to the tool's unit for the calculation (`engine/units.js`). This covers Indian, US and SI formats: gm%, g/L, mill/cumm, /cumm, lakhs/cumm, ×10E3/µL, L/L, fmol, ‰.
- Review before calculation, with source lines, confidence, unit notes and cross-checks between values. For OCR, decimal points are repaired from the reference range, and every value must be ticked.
- Multi-report cases and a batch summary with CSV download.
- Per-row unit selectors replace the single Conventional/SI switch, which now sets all rows at once.

### Clinical behaviour

- **Lab ranges first.** Every in-range or out-of-range decision now uses the laboratory's own reference intervals, entered next to each value. The decisions covered are anemia, MCV class, Ret-He, IRF, RDW-CV, ARC, WBC, platelets and the RBC upper limit. Generic values are used only for limits left blank, and every result lists each fallback used. This replaces the fixed India/USA/EU/WHO regional profiles.
- **Anemia definition is selectable**: the lab's Hb lower limit (default) or the WHO 2024 cutoff. The page says when the two disagree. A new severity outcome, "below lab only", covers Hb below the lab limit but not below the WHO cutoff.
- **Rules unchanged.** With no lab ranges entered, results equal v0.1.0 on the 9 presets and a 6,000-case random sweep.
- New example case: aplasia with pancytopenia.

### Sources

- Every number moved to `engine/thresholds.json`, labelled definition, method, tool convention or plausibility, with a source.
- All PubMed citations checked against PubMed (20 Dec 2026); WHO 2024 Table 3 checked value by value.
- Severe-reticulocytopenia criterion now cites BSH 2016 (Killick) instead of Camitta directly.
- **Open for review:** BSH 2016 gives < 60 ×10⁹/L for *automated* reticulocyte counts. I still use < 20.
- Ret-He 28 pg relabelled as a tool convention; Brugnara 2006 reported 27.2 pg.

### Structure

- The engine is a separate pure-JavaScript module (`engine/`), shared by the page, Node and the Worker. 27 published test vectors.
- The single-file page is built from source by `calculator/build.mjs`, with a new layout designed in Stitch. It adds a printable report, summary copy, lab-profile export and import, and SI units for ranges.
- The build fingerprint is now the SHA-256 of the engine script: thresholds, units and engine (it used to be the whole page script). Sign-offs on v0.1.0 builds count as "earlier builds".
- The sign-off registry moved to its own page (`signoff.html`) and the Worker to `server/`. Internal schema ids (`reticulocyte-cds-registry/2`, `reticulocyte-cds-signoff/1`) are kept for compatibility.

### Feedback

- New opt-in feedback form. It records how the values were entered (typed, or read from a report and how) and which read values the clinician corrected. It never sends report text or file names.
- The rest of the feedback pipeline: Identifiers are checked on the page and on the server, and the result is recalculated on the server. Data is stored in D1, with a public aggregate summary, admin export (JSONL/CSV, audit-logged), deletion, and IP hashes cleared after 30 days.
- New: feedback terms, privacy notice, export format (`docs/FEEDBACK_DATA.md`) and `tools/feedback-to-dataset.mjs`.

### Licence

- Apache License 2.0.

## 0.1.0 — November–December 2026

Internal build "Reticulocyte CDS" (single HTML page with an embedded engine, sign-off registry). See `docs/history/REVIEW_NOTES_v0.1.0.md`.
