# Knowledge sources

These are the sources I rely on, what I use each one for, and how I checked it. The machine-readable copy is `sources` in [`engine/thresholds.json`](engine/thresholds.json).

Checked on 20 December 2026. The PubMed records were read through the PubMed API; each PMID matched the cited title, first author, year and journal. PubMed's correction and retraction notices were also checked: only Killick 2016 carries a notice, a published correction. WHO guidelines were checked on WHO's publication pages and in the guideline PDF. This confirms that each citation is the paper named. It does not prove that each paper supports every use below. That is what I need clinical reviewers for.

| Id | Citation | Used for | Check |
|---|---|---|---|
| who2024 | World Health Organization. *Guideline on haemoglobin cutoffs to define anaemia in individuals and populations.* Geneva: WHO; 2024. ISBN 978-92-4-008854-2. [who.int](https://www.who.int/publications/i/item/9789240088542) | Hb cutoffs and mild/moderate/severe bands per group (Table 3); fallback Hb lower limits | Title, year and ISBN on WHO's page; all Table 3 values compared with the guideline PDF: match |
| who2020 | World Health Organization. *WHO guideline on use of ferritin concentrations to assess iron status in individuals and populations.* Geneva: WHO; 2020. ISBN 978-92-4-000012-4. [who.int](https://www.who.int/publications/i/item/9789240000124) | Ferritin thresholds quoted in advice text: below 12 µg/L (under 5 y) or 15 µg/L (5 y and over) when healthy; below 30 (children) or 70 µg/L (adults) with infection or inflammation | Title, date (21 April 2020) and ISBN on WHO's page; inflammation thresholds in WHO's NCBI Bookshelf edition |
| hillman1969 | Hillman RS. Characteristics of marrow production and reticulocyte maturation in normal man in response to anemia. *J Clin Invest.* 1969;48(3):443-53. PMID 5773082. [doi:10.1172/JCI106001](https://doi.org/10.1172/JCI106001) | Maturation-time anchors (45/35/25/15 % → 1.0/1.5/2.0/2.5 d), the corrected count and RPI | PubMed: matches |
| mentzer1973 | Mentzer WC Jr. Differentiation of iron deficiency from thalassaemia trait. *Lancet.* 1973;1(7808):882. PMID 4123424. [doi:10.1016/s0140-6736(73)91446-3](https://doi.org/10.1016/s0140-6736(73)91446-3) | Mentzer index, cutoff 13 | PubMed: matches |
| sehgal2015 | Sehgal K, Mansukhani P, Dadu T, Irani M, Khodaiji S. Sehgal index: a new index and its comparison with other complete blood count-based indices for screening of beta thalassemia trait in a tertiary care hospital. *Indian J Pathol Microbiol.* 2015;58(3):310-5. PMID 26275252. [doi:10.4103/0377-4929.162862](https://doi.org/10.4103/0377-4929.162862) | Sehgal index, cutoff 972 | PubMed: matches |
| killick2016 | Killick SB, Bown N, Cavenagh J, et al. Guidelines for the diagnosis and management of adult aplastic anaemia. *Br J Haematol.* 2016;172(2):187-207. PMID 26568159. [doi:10.1111/bjh.13853](https://doi.org/10.1111/bjh.13853) | Reticulocyte criterion for severe aplastic anaemia (ARC < 20 ×10⁹/L) | PubMed: matches. The guideline grades severity by the Camitta criteria and gives reticulocytes < 20 ×10⁹/L, but notes that automated counts run higher and gives **< 60 ×10⁹/L for automated counts** (its Table I, citing Rovo 2013). I still use 20 on analyzer ARC: **open for review.** **A correction was published:** Br J Haematol. 2016;175(3):546, [doi:10.1111/bjh.14408](https://doi.org/10.1111/bjh.14408); not checked against this use. A newer BSH guideline exists: Kulasekararaj A et al. Br J Haematol. 2024;204(3):784-804, PMID 38247114, [doi:10.1111/bjh.19236](https://doi.org/10.1111/bjh.19236); not yet reviewed for this criterion. |
| brugnara2006 | Brugnara C, Schiller B, Moran J. Reticulocyte hemoglobin equivalent (Ret He) and assessment of iron-deficient states. *Clin Lab Haematol.* 2006;28(5):303-8. PMID 16999719. [doi:10.1111/j.1365-2257.2006.00812.x](https://doi.org/10.1111/j.1365-2257.2006.00812.x) | Ret-He in iron-deficient states; transfusion/sepsis pitfall | PubMed: matches. The abstract reports a Ret-He cutoff of **27.2 pg** (sensitivity 93.3 %, specificity 83.2 %) in dialysis patients. My fallback of 28 pg is therefore my own convention, not this paper's value. |
| buttarello2008 | Buttarello M, Plebani M. Automated blood cell counts: state of the art. *Am J Clin Pathol.* 2008;130(1):104-16. PMID 18550479. [doi:10.1309/EK3C7CTDKNVPXVTN](https://doi.org/10.1309/EK3C7CTDKNVPXVTN) | IRF and early response to treatment | PubMed: matches |
| camaschella2015 | Camaschella C. Iron-deficiency anemia. *N Engl J Med.* 2015;372(19):1832-43. PMID 25946282. [doi:10.1056/NEJMra1401038](https://doi.org/10.1056/NEJMra1401038) | Ferritin as an acute-phase reactant; TSAT below 20 % | PubMed: matches |
| zandecki2007 | Zandecki M, Genevieve F, Gerard J, Godon A. Spurious counts and spurious results on haematology analysers: a review. Part II. *Int J Lab Hematol.* 2007;29(1):21-41. PMID 17224005. [doi:10.1111/j.1365-2257.2006.00871.x](https://doi.org/10.1111/j.1365-2257.2006.00871.x) | Spurious MCHC (cold agglutinins, lipemia); the implied-MCHC pre-analytical check | PubMed: matches. The 26.5–37.5 g/dL window itself is my own plausibility choice. |
| ryan2010 | Ryan K, Bain BJ, Worthington D, et al. Significant haemoglobinopathies: guidelines for screening and diagnosis. *Br J Haematol.* 2010;149(1):35-49. PMID 20067565. [doi:10.1111/j.1365-2141.2009.08054.x](https://doi.org/10.1111/j.1365-2141.2009.08054.x) | HbA2 above 3.5 % for beta-thalassemia trait (advice text) | PubMed: matches |

## Numbers with no single primary source

These are my own choices, labelled `tool_convention` in `thresholds.json`. They are the first things I want clinicians to review:

- RPI bands 2.0 and 2.5 (many texts use 2–3 as "adequate")
- Ret-He fallback lower limit 28 pg (Brugnara 2006 reported 27.2 pg)
- Severe reticulocytopenia at ARC < 20 ×10⁹/L on automated counts (BSH 2016 gives < 60 ×10⁹/L for automated counts)
- ARC ≥ 110 ×10⁹/L for "regenerative by ARC"
- IRF upper fallback 14 %; IRF < 3 % with severe reticulocytopenia
- MCV < 86 fL in the early-response rule
- Critical alert Hb < 5.0 g/dL or Hct < 15 %
- Ferritin 30 ng/mL in advice text
- Pitfall triggers (RPI 2.2 and 1.5, Mentzer 14)
- Group-adjusted normal Hct values for CRC

The mixed-deficiency pitfall states a general haematology principle; I cite no primary source for it. Fallback ranges other than Hb lower limits are generic textbook intervals, used only when a lab has not entered its own.

To propose a change, please open a **Threshold change** issue with the source.
