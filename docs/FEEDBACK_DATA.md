# Feedback data

This is how clinician feedback flows from the page to DAS Holding, what I store, and how I export it for analysis or for use in my other (including proprietary) software.

Feedback data belongs to DAS Holding under [FEEDBACK_TERMS.md](../FEEDBACK_TERMS.md). It is **not** part of the open-source release and must never be committed to this repository.

## Flow

1. The clinician presses **Send** on the page. Nothing is sent before that.
2. The page checks for identifiers (emails, long numbers, 12-digit IDs, dates, words such as UHID or MRN) and requires both consent boxes.
3. The Worker (`POST /api/feedback`) checks:
   - the bot check, origin and schema;
   - plausible numeric ranges and known fields only;
   - identifiers again;
   - at most 30 messages per network per hour.
4. The Worker **recalculates** the result with its own copy of the engine. It stores its own pattern next to the one the page reported, so a tampered page cannot change the stored label.
5. The record goes into D1 table `feedback` (see `server/migrations/0003_feedback.sql`).
6. Without a server (`feedbackUrl` empty), **Save as file** downloads the same JSON for the clinician to email to you.

## Request (`retic-feedback/1`)

```json
{
  "schema": "retic-feedback/1",
  "engine": { "appVersion": "1.0.0", "engineVersion": "1.0.0", "thresholdsVersion": "1.0.0", "buildHash": "<64 hex>" },
  "case": {
    "group": "female", "units": "conventional",
    "values": { "hb": 8.8, "hct": 26, "mcv": 72, "retic": 2.2, "rbc": 4.1, "rethe": 20.5 },
    "labRanges": { "hb": [12.0, 15.5], "mcv": [80, 100], "rethe": [null, null] },
    "options": { "anemiaDefinition": "lab", "crcMode": "standard45" },
    "analyzer": "Sysmex XN-1000",
    "input": { "method": "pdf", "extractorVersion": "1.0.0", "extracted": ["hb", "hct", "mcv", "retic", "plt"], "corrected": ["retic"], "added": [],
               "reportUnits": { "plt": "lakh/uL", "wbc": "/uL" }, "inferredUnits": [], "lowConfidence": [], "consistencyWarnings": 0, "rangesOnReport": ["hb", "plt"] }
  },
  "result": { "patternId": "nonregen_iron_restricted", "severity": "moderate", "metrics": {}, "flags": {}, "pitfalls": [] },
  "verdict": { "agree": false, "suggestedPatternId": "nonregen_thal_suspect", "finalDiagnosis": "Beta thal trait, HbA2 5.1%", "confirmedBy": "hplc", "comment": "..." },
  "reviewer": { "role": "pathologist", "country": "India", "contactEmail": "optional" },
  "consent": { "noIdentifiers": true, "termsAccepted": true, "termsVersion": "2026-12-20" }
}
```

## Export (`retic-feedback-export/1`)

Admin page → **Feedback** tab, or `GET /api/admin/feedback/export?format=jsonl|csv[&since=ISO-date][&includeContact=1]` behind Cloudflare Access. Every export is written to the tamper-evident audit log. Contact emails are left out unless `includeContact=1`.

Each JSONL line holds:

- `case`: inputs (always in the tool's units), the lab ranges, the options, and `input`, which says how the values got there:
  - `method`: manual, paste, text, csv, hl7, fhir, pdf, pdf-ocr or image;
  - which values were read from the report, and which the clinician corrected or added;
  - the report's own units;
  - which units were guessed;
  - how many cross-checks failed.
  This is what I use to measure and improve the report reader. Report text, source lines and file names are never sent;
- `tool`: the client and server pattern ids, plus the full server result;
- `label`: whether the clinician agrees, the suggested pattern, final diagnosis, how it was confirmed, and comment;
- `reviewer`: role and country;
- `build`: fingerprint and versions, and whether it was the current build at receipt.

Pattern ids are stable across versions; see `RetEngine.PATTERN_IDS`.

## From export to dataset

```sh
node tools/feedback-to-dataset.mjs retic-feedback-2027-01-31.jsonl out/jan
```

This writes `out/jan.dataset.csv`: one row per case, with inputs, the ranges used and whether each came from the lab, outputs recalculated with **the current engine**, the pattern at receipt, and `label_pattern`. It also writes `out/jan.report.txt`: agreement per pattern and the most common tool → clinician disagreements.

The dataset also carries `input_method`, `read_from_report`, `corrected_by_clinician` and `units_inferred`, for measuring the reader's accuracy by format.

`label_pattern` is the tool's pattern when the clinician agreed, otherwise the clinician's suggested pattern, and empty when the clinician chose "other" or gave no suggestion. `final_diagnosis` and `confirmed_by` are the stronger labels for a formal validation study.

## Using the data in other products

The feedback terms let DAS Holding use the data in its other products, including commercial ones, so I can import exports into PATHEX or other proprietary software. The rules I follow:

- Keep exports outside this repository and outside any public storage.
- Use `confirmed_by` to separate confirmed diagnoses from opinions, and `build.current` / `pattern_at_receipt` to see which rules the clinician was judging.
- Treat agreement rates as signals for rule review, not as accuracy estimates. Senders choose which cases to send, so the sample is not representative.
- Before publishing results, or using them in a regulatory submission, have the study design and data-protection basis reviewed. Retrospective validation normally needs ethics approval at the source hospitals.

## Retention and deletion

| Item | Retention |
|---|---|
| IP hash | Cleared after 30 days by the daily job |
| Contact email | Until deleted, or 3 years after last feedback (manual review; see PRIVACY.md) |
| Case data | Kept |

**Delete** on the admin page wipes a record's content (values, ranges, results, free text, email) and logs who deleted it and why.

The terms and privacy notice are a starting point written for this tool, not legal advice. Have them reviewed for India's DPDP Act 2023 (and GDPR if you collect from EU/UK users) before launch, and put your real contact address in place of `privacy@YOUR-DOMAIN`. The release check refuses to deploy while the placeholder is there.
