# Intended use

I made **Reticulocyte & Anemia Workup** as an educational calculation aid for licensed clinicians and laboratory professionals. It does the following:

- reads values from a lab report, or takes typed values;
- calculates the standard reticulocyte indices;
- compares them with the laboratory's reference ranges and published cutoffs;
- shows the published pattern the numbers fit, with the tests commonly ordered next.

**Who it is for.** Licensed physicians (haematology, pathology, internal medicine, paediatrics, obstetrics), laboratory physicians and scientists, and trainees under supervision.

**What it is not for:**

- diagnosing or treating, or replacing your clinical judgement or your laboratory's own interpretation;
- use by patients or the public;
- infants under 6 months (the tool withholds interpretation);
- deciding on transfusion, iron therapy or referral on its own;
- automated use on live patient data without a person checking the values. Values read from a report are always checked by the clinician before they are used.

**How to read the output.** Every result shows the rule that fired, the numbers it used, the unit conversions and the source of each reference range. You should be able to check each step by hand; see [METHODS.md](METHODS.md).

**Validation.** The formulas, unit conversions and report reader are tested. The pattern classifier is not clinically validated yet: there is no sensitivity, specificity or outcome data.

**Regulatory status.** No regulator has reviewed or cleared this software. Software that informs diagnosis can be regulated as a medical device:

- in India, under the Medical Devices Rules, 2017 (CDSCO);
- in the US, under FDA's guidance on clinical decision support software;
- in the EU, under the MDR.

If you deploy or modify it for clinical use, meeting those rules is your responsibility. Being open source does not change that.

**No warranty.** I provide it "as is" under the Apache License 2.0, without warranties of any kind.

— Navian, DAS Holding
