# Contributing

Thank you for helping. I welcome clinicians, lab professionals and developers alike. I maintain this project myself, so clear, specific reports help me most.

## Ways to help

- **A value was read wrongly from a report.** Open a *Bug* issue with the report layout (retyped, with fake values) and what was read. **Never attach a real report.**
- **A result looks wrong for a real case.** Open a *Clinical disagreement* issue. Give the values, ranges and patient group, what the tool said, and what you expected and why. **No patient identifiers.**
- **A threshold or rule should change.** Open a *Threshold change* issue with the source: guideline, paper, or your lab's validated interval.
- **A bug or a usability problem.** Open a *Bug* issue.
- **Code.** Open a pull request; see below.

The feedback box on the calculator page is a separate channel. What you send there goes to DAS Holding under the [feedback terms](FEEDBACK_TERMS.md) and is not an issue or a contribution to this repository.

## Rules for clinical changes

Any change in `engine/` that alters a result (rules, thresholds or unit conversions) needs all of the following before I merge it:

1. **A source** in `engine/thresholds.json` (`sources`) and in SOURCES.md, or the value labelled `tool_convention` with a note saying why.
2. **Review by a clinical reviewer** listed in `.github/CODEOWNERS` for `engine/`.
3. **Updated test vectors**: run `node tools/make-vectors.mjs` and explain every changed expectation in the pull request.
4. **A CHANGELOG entry** naming the rule, old and new value, and the source.
5. **The parity test** (`tests/legacy-parity.test.cjs`) still passes, or its expectations are updated with the reason stated.

A merged clinical change produces a new build fingerprint, and sign-offs on the old build do not carry over.

Changes to the report reader (`extract/`) need a synthetic test case in `tests/fixtures/reports` and in `tests/report-parser.test.mjs`. The reader is outside the fingerprint, because the clinician checks its output.

## Development

```sh
npm install && npm test                    # build + engine, parity, reader, page and report-flow tests
cd server && npm install && npm test       # Worker tests
node tools/format-thresholds.mjs           # tidy thresholds.json after editing
```

The page must keep working offline from a single file, so no external scripts, fonts or images in `calculator/src/`. The only exception is the PDF and OCR readers in `dist/vendor/`, which the page loads from its own site, never from a CDN, and only when a PDF or photo is opened. Clinical logic belongs in `engine/`, never in `calculator/src/app.js`.

## Sign-off (DCO)

Sign each commit to certify the [Developer Certificate of Origin](https://developercertificate.org/), which says you wrote the change or have the right to submit it:

```
git commit -s -m "Explain the change"
```

## Licence of contributions

Contributions are accepted under the Apache License 2.0, the licence of this repository (Apache-2.0 section 5). That licence allows anyone, DAS Holding included, to use contributed code in other software, including commercial software.

## Conduct

Be respectful and specific. I welcome clinical disagreement and expect it: argue from sources and cases. Never post patient-identifiable information. I will delete it and may lock the thread.
