# Review notes — Reticulocyte CDS v0.1.0 (logic revision, Nov 2026)

Version label unchanged at v0.1.0 by request. The calculation script changed, so the build fingerprint is new:
`e08cf490c924a89dfaf49424a9cc3c8ad1c183dea92f68cc56abf411af31ce59`
(previous UI-only build: `3c211804b2c6465034392bcf841933e798007beff6c9f25812a07d2182d9710c`).
After deploying, put the new value in `wrangler.toml` -> `CURRENT_BUILD_HASH` and redeploy the Worker.
Sign-offs recorded against the old fingerprint count as "earlier builds".

## Fixes applied
1. Non-anemic patients: RPI is no longer interpreted. New branch, classified by ARC, Ret-He and MCV:
   reticulocytosis without anemia (ARC >100) / iron-restricted erythropoiesis without anemia (Ret-He <28 or microcytic) /
   microcytosis without anemia - suspect thalassemia trait (Mentzer <13) / steady state. RPI tile shows "Not applicable".
2. Implied MCHC outside 26.5-37.5 g/dL: pattern withheld ("Interpretation withheld - pre-analytical check");
   only pre-analytical steps (warm to 37 C and re-run, check lipemia/hemolysis/WBC, smear for agglutination, DAT C3d / cold titre).
   Pitfalls are suppressed and the RPI tile reads "Unreliable - re-run sample".
3. Thal callout is computed from the values: Sehgal comparator (<972 concordant / >=972 discordant), RBC compared with the
   reference upper limit (no "erythrocytosis" unless above it), RDW-CV interpretation when entered.
4. Severity follows WHO 2024 Table 3 per group: severe <7.0 g/dL (pregnancy, children 6-59 mo), <8.0 (others);
   moderate lower bounds 9.5 (preg 2nd trimester, 6-23 mo), 10.0 (preg 1st/3rd, 24-59 mo), 11.0 (others).
   "Critical" (Hb <5.0 or Hct <15%) is labelled as a tool threshold. Low Hct with Hb >= cutoff is labelled "verify".
5. Severe-reticulocytopenia / aplasia alert now requires ARC <20 x10^9/L (and IRF <3% if reported), not RPI alone.
   With WBC/platelets entered it reports other cytopenias, or notes that normal counts favour pure red-cell aplasia.
6. Regenerative category names the rule that fired: "RPI x >= 2.5" or "ARC x >= 110 with RPI x >= 2.0".
7. One threshold set used by logic and all text (constants RPI_HYPO = 2.0, RPI_REGEN = 2.5):
   <2.0 hypoproliferative, 2.0-2.49 borderline, >=2.5 regenerative. KPI badge, explanations, chart, reference table aligned.
8. Optional WBC, platelet and RDW-CV inputs (SI/conventional, presets, clear, bounds, chart note).
   Bicytopenia / pancytopenia banner (WBC <4.0 generic adult, platelets <150). RDW >14.5% drives the mixed-deficiency
   callout and the mixed-deficiency pitfall.
9. New groups: adolescents 12-14 y (WHO 2024 cutoff <12.0 g/dL; other ranges generic) and infants <6 months
   (no WHO cutoff -> interpretation withheld). RPI now uses the continuous Hillman maturation factor
   (linear through 45/35/25/15% -> 1.0/1.5/2.0/2.5 d); the banded-table RPI is shown for comparison.
   Hct 40.0% vs 39.9% now gives RPI 2.13 vs 2.12 (previously 2.67 vs 1.77).

## Effect on the example cases (all 9 presets re-run)
- Same pattern as before for 7 presets; RPI values shift slightly (continuous factor), e.g. IDA 0.64 -> 0.65.
- Cold agglutinin preset: now "Interpretation withheld - pre-analytical check" (previously "ineffective erythropoiesis").
- Critical Hct preset: severity text now "Critical anemia (tool alert ...)".

## Reviewer decisions still open
- RPI_REGEN 2.5 and ARC_REGEN 110 are tool conventions; many texts use 2-3 for "adequate".
- WBC <4.0 is an adult limit; pediatric lower limits are higher. RDW-CV 14.5% and Ret-He 28 pg / IRF 14% are analyzer-specific.
- Ferritin thresholds (tool 30 ng/mL vs WHO 2020 15 ug/L) unchanged.

## Validation status
Formula-level correctness is not clinical validation. No accuracy or outcome data exist for the pattern classifier.
Before clinical use: retrospective validation against final diagnoses, and a regulatory check
(CDSCO SaMD rules in India; FDA CDS guidance, Jan 2026, in the US).

# Sign-off controls (Dec 2026) — calculation fingerprint unchanged (e08cf490c924…)
1. Identity: approval now requires an independent check (link to an admin-found institutional address, phone
   call-back, or published institutional address), each with its source page and an audit entry. "Not me" rejects
   the submission as impersonation.
2. Objections: rejections need a reason code; "do not approve" verdicts cannot be rejected as "other". Signed
   registry publishes rejected counts by build/verdict/reason and pending counts; the page shows them.
3. Audit log: UPDATE/DELETE blocked by database triggers; signed /api/audit-head; daily GitHub Action anchors
   the head and fails on any change to an anchored entry, log rollback or registry rollback.
4. Councils: canonical codes (NMC/IMR/NMR/MCI, all Indian state councils, GMC and others); ambiguous names refused;
   unrecognised councils need an admin-set code; duplicate index on code + normalised registration number.
5. GitHub-side: release check (key pin, fingerprint vs CURRENT_BUILD_HASH, no private keys) gates Pages and Worker
   deploys; CODEOWNERS; Worker deploys through a protected "production" environment.
Tests: tests/signoff.test.mjs 52/52, tests/page.test.cjs 8/8.
