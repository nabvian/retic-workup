# Methods

This is how the tool works, step by step, so that anyone can check it by hand. Engine 1.0.0, units 1.0.0, thresholds 1.0.0, report reader 1.0.0.

Every number named here is in [`engine/thresholds.json`](engine/thresholds.json). The code is in [`engine/retic-engine.js`](engine/retic-engine.js), [`engine/units.js`](engine/units.js) and [`extract/report-parser.js`](extract/report-parser.js). Sources are in [SOURCES.md](SOURCES.md).

I label each threshold as one of four kinds:

- **definition**: a published diagnostic criterion
- **method**: part of a published formula
- **tool convention**: a choice I made, open for clinical review
- **plausibility**: a data-entry sanity bound

## 0. Reading a lab report

The reader (`extract/report-parser.js`) runs in the browser. It turns a report into values, units and reference ranges, and nothing else.

- **Formats.** It detects the format by itself:
  - HL7 v2: OBX segments, by LOINC code, then by test name.
  - FHIR JSON: Observation resources, `valueQuantity`, `referenceRange`.
  - CSV: columns found from the header.
  - Plain text: one line at a time.
  PDFs are turned into text lines from their text layer, grouping text on the same baseline. Scanned PDFs and photos go through Tesseract OCR first.
- **Test names.** Each test is recognised by its common names and abbreviations:
  - Hb: Haemoglobin, Hemoglobin, HGB, Hb.
  - Hct: PCV, Packed Cell Volume, Haematocrit.
  - WBC: TLC, Total Leucocyte Count.
  - Ret-He: RET-He, CHr.

  Look-alikes are rejected on purpose: HbA2, HbF, electrophoresis, MCH vs MCHC, RDW-SD, nRBC, MPV, Reticulocyte Production Index, corrected retic count, RBC-He.
- **On each line** it takes the first number after the test name as the value. A pattern `a - b`, `a–b`, `a to b`, `< b` or `> a` is read as the reference range. Flags (H, L, *) are kept for display. Indian (`1,50,000`) and Western (`150,000`) digit grouping and decimal commas (`2,2`) are understood.
- **Patient group.** Only sex and age are read ("Age/Sex: 34 Y / F", "Sex: M", PID-7/8, FHIR Patient). A pregnancy mention asks for the trimester. Names, IDs, dates and addresses are never extracted.
- **Confidence.** Each value is marked high, medium or low:
  - high: unit and value agree;
  - medium: unit guessed from the size of the number;
  - low: several units possible, value and range on different scales, or an OCR repair.
- **OCR decimal repair** (photos and scans only). A number with no decimal point that falls far outside what its range allows is tried with the decimal point OCR most likely missed (361 → 3.61, "5" → 0.5). The variant that fits the report's own range and typical reference-interval sizes is kept, with a note. Genuine extremes (platelets 1200, retic 0.2 %) are left alone. Typed text is never "repaired".
- **Cross-checks.** On the report's own values:
  - Hb ÷ Hct vs the printed MCHC;
  - RBC × MCV vs Hct;
  - Hb ÷ RBC vs MCH;
  - retic % × RBC vs the printed ARC.
  Each disagreement is shown, because it usually means a misread digit.
- **Review gate.** Nothing is calculated until the clinician presses "Values checked: calculate". For OCR and low-confidence values, each one must be ticked first. Every edit the clinician makes is recorded (which values, not their text) so that the reader can be improved.

## 1. Inputs and units

Required: hemoglobin (Hb), hematocrit (Hct), MCV, reticulocyte %. Optional: RBC count, Ret-He, IRF, RDW-CV, WBC, platelets.

The engine calculates in one unit per test. Each row of the page can show a different unit, normally the one on the report. Every value **and** its reference range are converted before the calculation (`engine/units.js`):

| Test | Tool unit | Accepted units → conversion |
|---|---|---|
| Hb | g/dL | g/dL, gm%, g% ×1 · g/L ×0.1 · mmol/L ×1.6114 |
| Hct | % | % ×1 · L/L ×100 (an L/L entry above 1.2 is read as %) |
| MCV | fL | fL, cu microns, µm³ ×1 |
| RBC | ×10⁶/µL | ×10⁶/µL, million/cumm, ×10¹²/L ×1 · /cumm ×10⁻⁶ |
| Reticulocytes | % | % ×1 · ‰ ×0.1 · fraction ×100 |
| ARC | ×10⁹/L | ×10⁹/L, ×10³/µL ×1 · ×10⁶/µL, ×10¹²/L ×1000 · /cumm ×0.001 |
| Ret-He | pg | pg ×1 · fmol ÷ 0.06206 (monomeric Hb, 16,114.5 Da) |
| IRF | % | % ×1 · fraction ×100 |
| RDW-CV | % | % (RDW-SD in fL is a different test and is not used) |
| WBC | ×10⁹/L | ×10⁹/L, ×10³/µL, K/µL ×1 · /cumm ×0.001 |
| Platelets | ×10⁹/L | ×10⁹/L, ×10³/µL ×1 · lakhs/cumm ×100 · ×10⁴/µL ×10 · /cumm ×0.001 |

Unit spellings are normalised before matching: `x10^9/L`, `10*9/L` (UCUM), `x10E9/L`, `×10⁹/L`, `/cumm`, `/cmm`, `/mm³`, `/µL` and so on. The units module is part of the build fingerprint, because it changes the numbers the engine sees.

**Plausibility bounds** (values outside them are refused; check the units): Hb 1.2–26 g/dL, Hct 4–78 %, MCV 38–165 fL, retic 0.05–65 %, RBC 0.2–11, Ret-He 8–55 pg, IRF 0–85 %, WBC 0.1–500, platelets 1–3000, RDW-CV 8–40 %.

## 2. Reference ranges: lab first, fallback second

For each parameter, the engine takes the lower and upper limits from the laboratory's ranges (`labRanges`) where they are given. A limit that is not given comes from `fallbackRanges`, and the result lists it in `rangesFromFallback`. The page tags each row **Your lab**, **Part lab** or **Fallback**, and lists the fallbacks used above the suggested tests.

| Decision | Range used |
|---|---|
| Anemia (default definition) | Hb lower limit |
| Low Hct with normal Hb ("verify") | Hct lower limit |
| Microcytic / macrocytic | MCV lower / upper limit |
| Reticulocytosis without anemia | ARC upper limit |
| Iron-restricted erythropoiesis | Ret-He lower limit |
| Raised immature fraction | IRF upper limit |
| Raised RDW (mixed population, iron deficiency) | RDW-CV upper limit |
| Leukopenia, thrombocytopenia (bi/pancytopenia) | WBC, platelet lower limits |
| "RBC above the upper limit" in the thalassemia callout | RBC upper limit |

The fallback Hb lower limits equal the WHO 2024 cutoffs. The other fallback values are generic adult textbook intervals. They are wrong for children (higher WBC lower limits, lower MCV lower limits) and differ between analyzers (Ret-He, IRF, RDW-CV), which is why the page asks for the lab's own ranges.

## 3. Calculations

```
Corrected reticulocyte count (CRC, %)  = retic % × Hct / normal Hct
    normal Hct = 45 % (standard), or the group's value when "Group-adjusted" is chosen
    (female 42, male 45, pregnancy 37-38, adolescent 41, child 5-11 y 40, 24-59 mo 38, 6-23 mo 34; tool convention)
Maturation time (days)                 = max(1.0, min(2.5, 1.0 + 0.05 × (45 − Hct)))
    a straight line through Hillman's anchor points 45/35/25/15 % → 1.0/1.5/2.0/2.5 days.
    The banded table (≥40 → 1.0, 30-39.9 → 1.5, 20-29.9 → 2.0, <20 → 2.5) is shown for comparison only.
RPI                                    = CRC / maturation time
ARC (×10⁹/L)                           = retic % / 100 × RBC (×10¹²/L) × 1000
    with RBC not entered: RBC ≈ Hct × 10 / MCV (labelled "estimated")
Implied MCHC (g/dL)                    = Hb / Hct × 100
Mentzer index                          = MCV / RBC            (measured RBC only)
Sehgal index                           = MCV² / RBC           (measured RBC only)
```

The continuous maturation factor removes the step at band edges: Hct 40.0 % vs 39.9 % gives RPI 1.78 vs 1.77 (the banded table gives a jump).

## 4. Anemia and severity

**Anemia flag.** By default, Hb below the lab's lower limit. With "WHO 2024 cutoff" selected, Hb below the WHO 2024 cutoff for the group. Both comparisons are always computed. When they disagree, the page says so. Hct below its lower limit with Hb not low also counts as anemic, labelled "verify".

**Severity** (WHO 2024, Table 3), Hb in g/dL:

| Group | Anemia below | Mild | Moderate | Severe |
|---|---|---|---|---|
| Women 15 y and over, not pregnant | 12.0 | 11.0–11.9 | 8.0–10.9 | < 8.0 |
| Men 15 y and over | 13.0 | 11.0–12.9 | 8.0–10.9 | < 8.0 |
| Pregnancy, 1st trimester | 11.0 | 10.0–10.9 | 7.0–9.9 | < 7.0 |
| Pregnancy, 2nd trimester | 10.5 | 9.5–10.4 | 7.0–9.4 | < 7.0 |
| Pregnancy, 3rd trimester | 11.0 | 10.0–10.9 | 7.0–9.9 | < 7.0 |
| 12–14 y | 12.0 | 11.0–11.9 | 8.0–10.9 | < 8.0 |
| 5–11 y | 11.5 | 11.0–11.4 | 8.0–10.9 | < 8.0 |
| 24–59 months | 11.0 | 10.0–10.9 | 7.0–9.9 | < 7.0 |
| 6–23 months | 10.5 | 9.5–10.4 | 7.0–9.4 | < 7.0 |

WHO 2024 gives the adult rows for 15–65 years. Infants under 6 months have no WHO cutoff, and the engine withholds interpretation for them.

Other severity outcomes:

- **Critical**: Hb < 5.0 g/dL or Hct < 15 % (tool alert, not a WHO grade).
- **Below lab only**: Hb below the lab lower limit but not below the WHO cutoff, so no WHO grade.
- **Low Hct, verify**: Hct is low while Hb is not.

## 5. Pattern rules, in order

The first rule that applies sets the pattern. Each result records the rule that fired (`pattern.rule`) and a stable id (`pattern.id`).

0. **Implied MCHC outside 26.5–37.5 g/dL** → `withheld_preanalytical`. No pattern, and pitfalls are suppressed. The steps offered are pre-analytical checks: warm to 37 °C and re-run, check for lipemia, hemolysis or high WBC, look at the smear, and DAT C3d / cold titre if MCHC is high.
1. **Not anemic** (RPI is not interpreted):
   - ARC above the upper limit → `nonanemic_reticulocytosis`
   - Ret-He below the lower limit, or microcytic → `nonanemic_thal_suspect` if Mentzer < 13 with microcytosis, otherwise `nonanemic_iron_restricted`
   - otherwise → `nonanemic_steady_state`
2. **Regenerative**: RPI ≥ 2.5 → `regenerative_rpi`; or ARC ≥ 110 ×10⁹/L with RPI ≥ 2.0 → `regenerative_arc`.
3. **IRF above its upper limit** with a non-regenerative RPI: Ret-He reported and not low, with MCV < 86 fL → `early_regenerative_surge`; otherwise → `ineffective_erythropoiesis`.
4. **Ret-He below its lower limit, or microcytic** → `nonregen_thal_suspect` if Mentzer < 13 with microcytosis, otherwise `nonregen_iron_restricted`.
5. **Otherwise**: ARC < 20 ×10⁹/L (and IRF < 3 % if reported) → `severe_reticulocytopenia`. With WBC and platelets entered, the result names other cytopenias, or notes that normal counts favour pure red-cell aplasia. Otherwise → `nonregen_macrocytic` or `nonregen_normocytic`.

RPI bands: below 2.0 hypoproliferative; 2.0–2.49 borderline; 2.5 and over regenerative (tool convention; many texts use 2–3 as "adequate").

**Secondary callouts** for anemic patients, first match only:

1. Thalassemia-trait alert: Mentzer < 13 with microcytosis. It also reports the Sehgal index, RBC against its upper limit, and RDW-CV.
2. Functional iron restriction: Ret-He low with MCV not microcytic.
3. Possible mixed population: RDW-CV high, not microcytic, not regenerative.
4. Near a threshold: RPI within 0.2 of 2.0 or 2.5, or the banded RPI falls in a different band.

**Bi- and pancytopenia**: two or three of anemia, WBC below its lower limit, platelets below their lower limit.

## 6. Pitfalls

A pitfall is shown when its condition is met. None are shown when interpretation is withheld.

| Pitfall | Shown when |
|---|---|
| Inflammation masks iron deficiency | RPI < 2.2 and (microcytic or Ret-He low) |
| Thalassemia trait vs iron deficiency | microcytic, or Mentzer < 14 |
| Mixed deficiency gives a normal MCV | anemic, MCV in range, RPI < 2.0, RDW high or not entered |
| Transfusion, CKD, sepsis | anemic and (Ret-He low with MCV not low, or RPI < 1.5) |
| Early treatment window | IRF above upper limit and RPI < 2.5 |

The trigger numbers 2.2, 14 and 1.5 are tool conventions.

## 7. What changed from v0.1.0

The rules are the same as v0.1.0. With no lab ranges entered, the new engine gives the same RPI, CRC, ARC, anemia flag, severity class, pattern and pitfalls on all 9 presets and a 6,000-case random sweep (`tests/legacy-parity.test.cjs`). What changed:

- Ranges now come from the lab (per input, or read from the report) instead of fixed regional profiles.
- Values can be read from a report, in the report's units.
- The anemia definition can be switched between the lab limit and WHO 2024.
- Every number moved into `thresholds.json`.
- The engine moved out of the page.

## 8. Limitations

- Formula-level correctness is not clinical validation.
- The report reader is tested on synthetic reports. Real layouts vary, and OCR of photos can misread digits that no check catches. That is why every value is reviewed by the clinician before it is used.
- Analyzer-specific parameters (Ret-He, IRF, RDW-CV) are only as good as the ranges entered.
- Iron studies, B12/folate, hemolysis markers, smear findings and the clinical history are not inputs. The suggested next tests point to them.
- Pediatric use needs pediatric lab ranges. Infants under 6 months are not supported.
