/*
 * Reticulocyte & Anemia Workup — calculation engine
 * Copyright 2026 DAS Holding. Licensed under the Apache License, Version 2.0 (see LICENSE).
 *
 * Pure functions only: no DOM, no network, no storage. The same file runs in the browser page,
 * in Node (tests, scripts) and in the Cloudflare Worker (feedback re-computation).
 *
 *   RetEngine.evaluate(input, options) -> result
 *
 * input   (conventional units): { group, hb, hct, mcv, retic, rbc?, rethe?, irf?, wbc?, plt?, rdw? }
 *         group is a key of thresholds.groups ('female', 'male', 'preg1', ...).
 * options { labRanges?: { hb:[lo,hi], hct:[lo,hi], ... }   your laboratory's reference intervals
 *           anemiaDefinition?: 'lab' (default) | 'who2024'
 *           crcMode?: 'standard45' (default) | 'groupAdjusted'
 *           units?: 'conventional' (default) | 'si'           affects text formatting only
 *           thresholds?: object                                 defaults to engine/thresholds.json }
 *
 * Every reference interval comes from labRanges when both needed bounds are given there;
 * otherwise from thresholds.fallbackRanges, and the result lists it under rangesFromFallback.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RetEngine = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var ENGINE_VERSION = '1.0.0';
  var DEFAULT_THRESHOLDS = null; // set by setDefaultThresholds() or passed in options

  function isNum(v) { return typeof v === 'number' && isFinite(v); }
  function num(v) { return isNum(v) ? v : null; }
  function f1(v) { return v.toFixed(1); }
  function f2(v) { return v.toFixed(2); }

  // ---------------------------------------------------------------- ranges
  function resolveRanges(group, labRanges, T) {
    var out = {}, lab = labRanges || {}, fb = T.fallbackRanges;
    var g = fb.byGroup[group] || {};
    Object.keys(T.parameters).forEach(function (p) {
      var fallback = g[p] ? g[p] : (fb.common[p] ? fb.common[p].range : [null, null]);
      var l = Array.isArray(lab[p]) ? lab[p] : [null, null];
      var lo = isNum(l[0]) ? l[0] : null, hi = isNum(l[1]) ? l[1] : null;
      out[p] = {
        lo: lo !== null ? lo : fallback[0], hi: hi !== null ? hi : fallback[1],
        loSource: lo !== null ? 'lab' : 'fallback', hiSource: hi !== null ? 'lab' : 'fallback'
      };
    });
    return out;
  }

  // Which bound of which range each decision used; filled as rules run.
  function tracker(R) {
    var used = {};
    return {
      lo: function (p) { used[p + '.lo'] = R[p].loSource; return R[p].lo; },
      hi: function (p) { used[p + '.hi'] = R[p].hiSource; return R[p].hi; },
      used: used
    };
  }

  // ---------------------------------------------------------------- validation
  function validate(x, T) {
    var missing = [], errors = [], fields = [];
    if (x.hb === null) missing.push('hb');
    if (x.hct === null) missing.push('hct');
    if (x.mcv === null) missing.push('mcv');
    if (x.retic === null) missing.push('retic');
    var P = T.plausibility;
    Object.keys(P).forEach(function (k) {
      if (k === 'kind') return;
      var v = x[k];
      if (v === null || v === undefined) return;
      var lo = P[k][0], hi = P[k][1];
      var bad = (k === 'retic' || k === 'rbc') ? (v <= (k === 'rbc' ? lo : 0) || v > hi) : (v < lo || v > hi);
      if (bad) { errors.push({ field: k, value: v, min: lo, max: hi }); fields.push(k); }
    });
    return { missing: missing, errors: errors, fields: fields };
  }

  // ---------------------------------------------------------------- metrics
  function computeMetrics(x, G, R, use, opt, T) {
    var r = T.rules;
    var normHct = opt.crcMode === 'groupAdjusted' ? G.crcNormHct : r.standardCrcHct.value;
    var hct = x.hct, hb = x.hb, mcv = x.mcv, retic = x.retic, rbc = x.rbc;

    var matCont = Math.max(1.0, Math.min(2.5, 1.0 + 0.05 * (45.0 - hct)));
    var matBand, matBandLabel;
    if (hct >= 40.0) { matBand = 1.0; matBandLabel = 'Hct 40% and over'; }
    else if (hct >= 30.0) { matBand = 1.5; matBandLabel = 'Hct 30-39.9%'; }
    else if (hct >= 20.0) { matBand = 2.0; matBandLabel = 'Hct 20-29.9%'; }
    else { matBand = 2.5; matBandLabel = 'Hct under 20%'; }

    var crc = retic * (hct / normHct);
    var rpi = crc / matCont;
    var rpiBand = crc / matBand;

    var impliedMchc = (hb / hct) * 100.0;
    var mchcDiscordant = impliedMchc < r.impliedMchcMin.value || impliedMchc > r.impliedMchcMax.value;

    var rbcEstimated = rbc === null ? (hct * 10.0) / mcv : null;
    var effectiveRbc = rbc !== null ? rbc : rbcEstimated;
    var arc = (retic / 100.0) * effectiveRbc * 1000.0; // x10^9/L
    var mentzer = rbc !== null ? mcv / rbc : null;
    var sehgal = rbc !== null ? (mcv * mcv) / rbc : null;

    // Anemia: lab lower limit (default) or WHO 2024 cutoff. Both are always reported.
    var whoCut = G.whoHbCutoff;
    var labHbLo = use.lo('hb');
    var useLab = opt.anemiaDefinition !== 'who2024';
    var hbCut = useLab ? labHbLo : whoCut;
    var anemicByHb = hb < hbCut;
    var anemicByWho = hb < whoCut;
    var anemicByLab = labHbLo !== null && hb < labHbLo;
    var hctLo = use.lo('hct');
    var lowHct = hctLo !== null && hct < hctLo;
    var isAnemic = anemicByHb || lowHct;
    var critical = hb < r.criticalHbBelow.value || hct < r.criticalHctBelow.value;

    var mcvLo = use.lo('mcv'), mcvHi = use.hi('mcv');
    var isMicrocytic = mcvLo !== null && mcv < mcvLo;
    var isMacrocytic = mcvHi !== null && mcv > mcvHi;

    var isLeukopenic = x.wbc !== null && use.lo('wbc') !== null && x.wbc < R.wbc.lo;
    var isThrombocytopenic = x.plt !== null && use.lo('plt') !== null && x.plt < R.plt.lo;
    var lowLines = [isAnemic ? 'anemia' : null, isLeukopenic ? 'leukopenia' : null, isThrombocytopenic ? 'thrombocytopenia' : null].filter(Boolean);
    var cytopenia = lowLines.length === 3 ? 'pancytopenia' : (lowLines.length === 2 ? 'bicytopenia' : null);
    var rdwHigh = x.rdw !== null && use.hi('rdw') !== null && x.rdw > R.rdw.hi;
    var retheLow = x.rethe !== null && use.lo('rethe') !== null && x.rethe < R.rethe.lo;
    var irfHigh = x.irf !== null && use.hi('irf') !== null && x.irf > R.irf.hi;

    return {
      normHct: normHct, matCont: matCont, matBand: matBand, matBandLabel: matBandLabel,
      crc: crc, rpi: rpi, rpiBand: rpiBand, impliedMchc: impliedMchc, mchcDiscordant: mchcDiscordant,
      rbcEstimated: rbcEstimated, effectiveRbc: effectiveRbc, arc: arc, mentzer: mentzer, sehgal: sehgal,
      hbCutoffUsed: hbCut, hbCutoffBasis: useLab ? 'lab' : 'who2024', whoHbCutoff: whoCut, labHbLower: labHbLo,
      anemicByHb: anemicByHb, anemicByWho: anemicByWho, anemicByLab: anemicByLab, lowHct: lowHct,
      isAnemic: isAnemic, critical: critical, isMicrocytic: isMicrocytic, isMacrocytic: isMacrocytic,
      isLeukopenic: isLeukopenic, isThrombocytopenic: isThrombocytopenic, lowLines: lowLines, cytopenia: cytopenia,
      rdwHigh: rdwHigh, retheLow: retheLow, irfHigh: irfHigh
    };
  }

  function severity(x, G, m, T) {
    var r = T.rules;
    if (!m.isAnemic) return { id: 'none', text: 'Not anemic (Hb at or above the ' + (m.hbCutoffBasis === 'lab' ? "lab's lower limit" : 'WHO 2024 cutoff') + ')' };
    if (m.critical) return { id: 'critical', text: 'Critical anemia (tool alert: Hb below ' + f1(r.criticalHbBelow.value) + ' g/dL or Hct below ' + r.criticalHctBelow.value + '%)' };
    if (!m.anemicByHb) return { id: 'low_hct_verify', text: 'Low Hct with Hb at or above ' + f1(m.hbCutoffUsed) + ' g/dL: verify (anemia is defined by Hb)' };
    if (!m.anemicByWho) return { id: 'below_lab_only', text: 'Below the lab lower limit (' + f1(m.labHbLower) + ' g/dL) but not below the WHO 2024 cutoff (' + f1(m.whoHbCutoff) + ' g/dL): no WHO grade' };
    if (x.hb < G.whoSevereBelow) return { id: 'severe', text: 'WHO 2024 severe anemia (Hb below ' + f1(G.whoSevereBelow) + ' g/dL)' };
    if (x.hb < G.whoModerateBelow) return { id: 'moderate', text: 'WHO 2024 moderate anemia (Hb ' + f1(G.whoSevereBelow) + ' to ' + f1(G.whoModerateBelow - 0.1) + ' g/dL)' };
    return { id: 'mild', text: 'WHO 2024 mild anemia (Hb ' + f1(G.whoModerateBelow) + ' to ' + f1(G.whoHbCutoff - 0.1) + ' g/dL)' };
  }

  // ---------------------------------------------------------------- text helpers
  function fmtHb(v, opt) { return opt.units === 'si' ? Math.round(v * 10) + ' g/L' : f1(v) + ' g/dL'; }
  function fmtRethe(v, opt, T) { return opt.units === 'si' ? f2(v * T.units.pgToFmol) + ' fmol (' + f1(v) + ' pg)' : f1(v) + ' pg'; }
  function srcTag(R, p, b) { return R[p][b + 'Source'] === 'lab' ? 'lab' : 'fallback'; }
  function limitTxt(R, p, b, unit) {
    var v = R[p][b];
    return (srcTag(R, p, b) === 'lab' ? "your lab's " : 'the fallback ') + (b === 'lo' ? 'lower' : 'upper') + ' limit ' + v + (unit ? ' ' + unit : '');
  }
  function zone(rpi, r) { return rpi < r.rpiHypoBelow.value ? 'hypo' : (rpi < r.rpiRegenAtLeast.value ? 'borderline' : 'regen'); }
  function rpiText(rpi, r) {
    var z = zone(rpi, r), lo = r.rpiHypoBelow.value, hi = r.rpiRegenAtLeast.value;
    if (z === 'hypo') return 'RPI ' + f2(rpi) + ', below the ' + f1(lo) + ' hypoproliferative threshold';
    if (z === 'borderline') return 'RPI ' + f2(rpi) + ', in the ' + f1(lo) + '-' + f2(hi - 0.01) + ' borderline band';
    return 'RPI ' + f2(rpi) + ', at or above the ' + f1(hi) + ' regenerative threshold';
  }
  function step(priority, title, detail) { return { priority: priority, title: title, detail: detail }; }

  function thalCallout(x, m, R, T) {
    var r = T.rules;
    var s = m.sehgal < r.sehgalBelow.value
      ? 'Sehgal ' + Math.round(m.sehgal) + ' (below ' + r.sehgalBelow.value + ', concordant)'
      : 'Sehgal ' + Math.round(m.sehgal) + ' (' + r.sehgalBelow.value + ' or more, discordant: favours iron deficiency)';
    var up = R.rbc.hi;
    var rbcT = up === null ? 'RBC ' + f2(x.rbc) + ' x10^6/uL (no upper limit entered)'
      : (x.rbc > up ? 'RBC ' + f2(x.rbc) + ' x10^6/uL, above ' + limitTxt(R, 'rbc', 'hi')
                    : 'RBC ' + f2(x.rbc) + ' x10^6/uL (not above ' + limitTxt(R, 'rbc', 'hi') + ')');
    var rdwT = x.rdw !== null
      ? ' RDW-CV ' + f1(x.rdw) + '% (' + (m.rdwHigh ? 'raised, which favours iron deficiency' : 'not raised, which is more typical of thalassemia trait') + ').'
      : '';
    return 'Beta-thalassemia trait alert: Mentzer ' + f1(m.mentzer) + ' (below ' + r.mentzerBelow.value + '); ' + s + '; ' + rbcT + '.' + rdwT +
      ' Order Hb HPLC (HbA2) before prolonged iron therapy. These indices are screening aids only, and iron deficiency can coexist with thalassemia trait.';
  }

  // ---------------------------------------------------------------- pattern classifier
  function classify(x, G, m, R, opt, T) {
    var r = T.rules;
    var retheT = x.rethe !== null ? fmtRethe(x.rethe, opt, T) : 'not reported';
    var arcT = 'ARC ' + f1(m.arc) + ' x10^9/L';
    var thal = m.mentzer !== null && m.isMicrocytic && m.mentzer < r.mentzerBelow.value;
    var ferr = 'Ferritin below ' + r.ferritinLowTool.value + ' ng/mL (tool threshold; WHO 2020: below 15 ug/L)';
    var retheCut = R.rethe.lo;

    // 0. Pre-analytical guard
    if (m.mchcDiscordant) {
      var high = m.impliedMchc > r.impliedMchcMax.value;
      var s0 = [
        step('Pre-analytical', high ? 'Warm the EDTA sample to 37 C for 15-30 min and re-run the CBC' : 'Re-check the transcribed Hb and Hct values',
          high ? 'Cold agglutinins clump red cells at room temperature, falsely lowering RBC and Hct and raising MCV and MCHC. Re-entering the warmed values allows interpretation.'
               : 'Confirm units (g/dL vs g/L; % vs L/L) and the analyzer printout.'),
        step('Pre-analytical', 'Check the sample for lipemia, hemolysis, icterus or a very high WBC', 'These interfere with Hb or Hct measurement. Plasma replacement or a manual spun Hct may be needed.'),
        step('First-line', 'Peripheral blood smear: look for red-cell agglutination', 'Agglutination on the smear supports cold-reactive antibodies; spherocytes suggest a true high MCHC.')
      ];
      if (high) s0.push(step('Conditional', 'DAT (C3d) and cold agglutinin titre if agglutination is confirmed', 'Evaluates cold agglutinin disease or syndrome (e.g. Mycoplasma, EBV, lymphoproliferative disorders).'));
      return { id: 'withheld_preanalytical', tone: 'warning', rule: 'impliedMchc outside ' + r.impliedMchcMin.value + '-' + r.impliedMchcMax.value,
        category: 'Interpretation withheld: pre-analytical check',
        headline: 'Implied MCHC ' + f1(m.impliedMchc) + ' g/dL: red-cell indices unreliable, no pattern assigned',
        explanation: 'Hb ' + fmtHb(x.hb, opt) + ' and Hct ' + f1(x.hct) + '% are inconsistent (expected Hct about Hb x 3). Hct, MCV, RBC and every index derived from them (CRC, RPI, ARC, Mentzer) cannot be trusted until the sample is re-run. ' +
          (high ? 'A high implied MCHC suggests red-cell agglutination (cold agglutinins), lipemia, or a data-entry error.' : 'A low implied MCHC suggests a data-entry error or sample dilution.'),
        secondary: null, steps: s0, sources: ['zandecki2007'] };
    }

    // 1. Not anemic: RPI is not interpreted
    if (!m.isAnemic) {
      var cutT = 'Hb ' + fmtHb(x.hb, opt) + ' is at or above the ' + (m.hbCutoffBasis === 'lab' ? limitTxt(R, 'hb', 'lo', 'g/dL') : 'WHO 2024 cutoff ' + f1(m.whoHbCutoff) + ' g/dL');
      var arcHi = R.arc.hi;
      if (arcHi !== null && m.arc > arcHi) {
        return { id: 'nonanemic_reticulocytosis', tone: 'info', rule: 'ARC above ' + limitTxt(R, 'arc', 'hi'),
          category: 'Reticulocytosis without anemia',
          headline: 'Raised reticulocyte output with Hb in range: consider compensated hemolysis or recovery',
          explanation: cutT + ', but ' + arcT + ' is above ' + limitTxt(R, 'arc', 'hi') + '. RPI is not used because it is defined only for anemia.',
          secondary: thal ? thalCallout(x, m, R, T) : null,
          steps: [
            step('First-line', 'Peripheral blood smear', 'Look for spherocytes, elliptocytes, bite cells or target cells (compensated hereditary hemolysis, G6PD deficiency, hemoglobinopathy).'),
            step('First-line', 'Hemolysis panel: LDH, haptoglobin, unconjugated bilirubin', 'Normal results make ongoing hemolysis unlikely.'),
            step('Clinical check', 'Recent bleeding, hematinic treatment or altitude exposure', 'Recovery after blood loss or replacement therapy raises reticulocytes before Hb normalizes.'),
            step('Follow-up', 'Repeat CBC and reticulocyte count in 2-4 weeks', 'Persistent reticulocytosis without explanation warrants hematology review.')
          ], sources: [] };
      }
      if (m.retheLow || m.isMicrocytic) {
        return { id: thal ? 'nonanemic_thal_suspect' : 'nonanemic_iron_restricted', tone: 'warning',
          rule: m.retheLow ? 'Ret-He below ' + limitTxt(R, 'rethe', 'lo', 'pg') : 'MCV below ' + limitTxt(R, 'mcv', 'lo', 'fL'),
          category: thal ? 'Microcytosis without anemia: suspect thalassemia trait' : 'Iron-restricted erythropoiesis without anemia',
          headline: thal ? 'Microcytosis with Mentzer below ' + r.mentzerBelow.value + ' and Hb in range: suspect thalassemia trait'
                         : 'Iron-restricted erythropoiesis without anemia: possible latent iron deficiency',
          explanation: cutT + ', but ' + (m.retheLow ? 'reticulocyte hemoglobin is low (Ret-He ' + retheT + ', below ' + limitTxt(R, 'rethe', 'lo', 'pg') + ')' : 'red cells are microcytic') +
            ' with MCV ' + x.mcv.toFixed(0) + ' fL. RPI is not used because it is defined only for anemia.',
          secondary: thal ? thalCallout(x, m, R, T) : null,
          steps: [
            step('First-line', 'Serum ferritin + transferrin saturation', ferr + ' supports iron depletion. With inflammation, ferritin below 100 ng/mL and TSAT below ' + r.tsatLow.value + '% suggest iron restriction.'),
            step('First-line', 'CRP or ESR', 'Acute-phase ferritin elevation can mask iron deficiency; inflammation also lowers Ret-He.'),
            step(thal ? 'High priority' : 'Conditional', 'Hemoglobin HPLC / capillary electrophoresis (HbA2, HbF, variants)',
              thal ? 'Mentzer below ' + r.mentzerBelow.value + ' with microcytosis: quantify HbA2 (above ' + r.hba2Above.value + '% supports beta-thalassemia trait) before prescribing iron.'
                   : 'Order if microcytosis persists after iron repletion, or family/regional history suggests thalassemia or HbE.'),
            step('Etiology', 'Assess source of iron loss or poor intake when depletion is confirmed', 'Menstrual history, pregnancy, blood donation, diet, celiac screen; GI evaluation in men and post-menopausal women.')
          ], sources: thal ? ['mentzer1973', 'sehgal2015', 'ryan2010'] : ['brugnara2006', 'who2020'] };
      }
      return { id: 'nonanemic_steady_state', tone: 'ok', rule: 'not anemic, ARC and Ret-He not flagged',
        category: 'Balanced steady-state erythropoiesis',
        headline: 'Not anemic for ' + G.label,
        explanation: cutT + ', ' + arcT + ' is not raised' + (x.rethe !== null ? ', and Ret-He is ' + retheT : '') + '.',
        secondary: null,
        steps: [
          step('Routine', 'No anemia work-up required on these values', 'Indices are within the reference limits used.'),
          step('Preventive', 'Consider serum ferritin if at high risk of latent iron depletion', 'Menstruating women, pregnancy, regular blood donors: ' + ferr.charAt(0).toLowerCase() + ferr.slice(1) + ' suggests non-anemic iron depletion.')
        ], sources: [] };
    }

    // Secondary callout for anemic patients
    var secondary = null;
    if (thal) secondary = thalCallout(x, m, R, T);
    else if (!m.isMicrocytic && m.retheLow) secondary = 'Functional iron restriction signature: mature RBC MCV is ' + x.mcv.toFixed(0) + ' fL (not microcytic), but newly formed reticulocytes are iron-restricted (Ret-He ' + retheT + ', below ' + limitTxt(R, 'rethe', 'lo', 'pg') + '). Typical of acute inflammation (hepcidin surge), early iron deficiency, or functional iron deficiency on ESA therapy.';
    else if (!m.isMicrocytic && m.rdwHigh && zone(m.rpi, r) !== 'regen') secondary = 'Mixed red-cell population possible: RDW-CV ' + f1(x.rdw) + '% (above ' + limitTxt(R, 'rdw', 'hi', '%') + ') with MCV ' + x.mcv.toFixed(0) + ' fL. Combined iron and B12/folate deficiency can produce a normal MCV; review the smear for a dimorphic picture.';
    else if (Math.abs(m.rpi - r.rpiHypoBelow.value) < r.nearThresholdMargin.value || Math.abs(m.rpi - r.rpiRegenAtLeast.value) < r.nearThresholdMargin.value || zone(m.rpi, r) !== zone(m.rpiBand, r))
      secondary = 'Near a decision threshold: ' + rpiText(m.rpi, r) + ' (continuous maturation ' + f2(m.matCont) + ' d); the banded textbook table gives RPI ' + f2(m.rpiBand) + ' (' + f1(m.matBand) + ' d). Interpret alongside ' + arcT + '.';

    // 2. Regenerative
    var viaRpi = m.rpi >= r.rpiRegenAtLeast.value;
    var viaArc = !viaRpi && m.arc >= r.arcRegenAtLeast.value && m.rpi >= r.rpiHypoBelow.value;
    if (viaRpi || viaArc) {
      return { id: viaRpi ? 'regenerative_rpi' : 'regenerative_arc', tone: 'critical',
        rule: viaRpi ? 'RPI ' + f2(m.rpi) + ' >= ' + f1(r.rpiRegenAtLeast.value) : 'ARC ' + m.arc.toFixed(0) + ' >= ' + r.arcRegenAtLeast.value + ' with RPI ' + f2(m.rpi) + ' >= ' + f1(r.rpiHypoBelow.value),
        category: viaRpi ? 'Regenerative (RPI ' + f2(m.rpi) + ' >= ' + f1(r.rpiRegenAtLeast.value) + ')'
                         : 'Regenerative (ARC ' + m.arc.toFixed(0) + ' >= ' + r.arcRegenAtLeast.value + ' with RPI ' + f2(m.rpi) + ' >= ' + f1(r.rpiHypoBelow.value) + ')',
        headline: 'Regenerative marrow response: suspect hemolysis or recent hemorrhage',
        explanation: 'Marrow output is increased (' + rpiText(m.rpi, r) + '; ' + arcT + (x.irf !== null ? ', IRF ' + f1(x.irf) + '%' : '') + '). The marrow is compensating for peripheral red-cell destruction or blood loss.',
        secondary: secondary,
        steps: [
          step('STAT / first-line', 'Peripheral blood smear review', 'Schistocytes (TTP/HUS/DIC), spherocytes (warm AIHA / hereditary spherocytosis), bite/blister cells (G6PD deficiency), sickle cells, or malaria.'),
          step('First-line', 'Hemolysis panel: LDH, haptoglobin, unconjugated bilirubin', 'Raised LDH, low haptoglobin (below 25 mg/dL) and indirect hyperbilirubinemia support hemolysis.'),
          step('First-line', 'Direct antiglobulin test (IgG and C3d)', 'Separates autoimmune hemolysis (warm IgG or cold C3d) from hereditary or mechanical causes.'),
          step('Clinical check', 'Assess for acute or subacute blood loss', 'Reticulocytosis peaks 4-7 days after GI, obstetric, trauma or retroperitoneal hemorrhage.'),
          step('Targeted', 'G6PD assay, EMA binding / osmotic fragility, or Hb HPLC', 'If DAT is negative and the smear suggests an enzymopathy, membranopathy or hemoglobinopathy.')
        ], sources: ['hillman1969'] };
    }

    // 3. High IRF with non-regenerative RPI
    if (m.irfHigh) {
      var postTx = x.mcv < r.postTreatmentMcvBelow.value && x.rethe !== null && !m.retheLow;
      if (postTx) {
        return { id: 'early_regenerative_surge', tone: 'info', rule: 'IRF above ' + limitTxt(R, 'irf', 'hi', '%') + ', Ret-He not low, MCV below ' + r.postTreatmentMcvBelow.value,
          category: 'Early regenerative surge (high IRF + replete Ret-He)',
          headline: 'Early marrow response (48-72 h after iron/hematinic therapy) vs. dyserythropoiesis',
          explanation: rpiText(m.rpi, r) + ' and MCV ' + x.mcv.toFixed(0) + ' fL remain low, but immature reticulocytes have risen (IRF ' + f1(x.irf) + '%, above ' + limitTxt(R, 'irf', 'hi', '%') + ') with normal reticulocyte hemoglobin (Ret-He ' + retheT + ').',
          secondary: secondary,
          steps: [
            step('Medication check', 'Confirm iron, B12, folate or ESA started in the past 2-7 days', 'IRF and Ret-He rise within 48-72 h of effective replacement, 5-7 days before Hb rises.'),
            step('Follow-up', 'Repeat CBC and reticulocyte count in 7 days', 'Confirm the reticulocyte peak and a subsequent Hb rise (about 1 g/dL every 2-3 weeks).'),
            step('If untreated', 'Work up ineffective erythropoiesis / thalassemia intermedia', 'Without recent hematinics, high IRF with a low RPI suggests intramedullary precursor loss.')
          ], sources: ['buttarello2008'] };
      }
      return { id: 'ineffective_erythropoiesis', tone: 'purple', rule: 'IRF above ' + limitTxt(R, 'irf', 'hi', '%') + ' with non-regenerative RPI',
        category: 'High IRF with non-regenerative RPI (ineffective erythropoiesis)',
        headline: 'Inadequate output with high IRF: suspect ineffective erythropoiesis',
        explanation: 'Effective red-cell output is not increased (' + rpiText(m.rpi, r) + '), yet the immature reticulocyte fraction is raised (IRF ' + f1(x.irf) + '%, above ' + limitTxt(R, 'irf', 'hi', '%') + '). Erythroid precursors proliferate but are lost in the marrow before release.',
        secondary: secondary,
        steps: [
          step('First-line', 'Serum vitamin B12 and folate', 'Megaloblastic anemia causes intramedullary hemolysis with macro-ovalocytes and hypersegmented neutrophils.'),
          step('First-line', 'Peripheral smear with WBC and platelet review', 'Dysplastic neutrophils (hypogranular, pseudo-Pelger-Huet), basophilic stippling, dimorphic red cells, and other cytopenias.'),
          step('Hematology', 'Bone marrow aspirate and biopsy, iron stain, karyotype/NGS', 'If B12/folate are normal: evaluate for MDS, ring sideroblasts or congenital dyserythropoietic anemia.')
        ], sources: ['buttarello2008'] };
    }

    // 4. Non-regenerative + iron-restricted
    if (m.retheLow || m.isMicrocytic) {
      return { id: thal ? 'nonregen_thal_suspect' : 'nonregen_iron_restricted', tone: 'warning',
        rule: m.retheLow ? 'Ret-He below ' + limitTxt(R, 'rethe', 'lo', 'pg') : 'MCV below ' + limitTxt(R, 'mcv', 'lo', 'fL'),
        category: thal ? 'Microcytic, non-regenerative: suspect thalassemia trait' : 'Non-regenerative + iron-restricted',
        headline: thal ? 'Microcytic anemia with Mentzer below ' + r.mentzerBelow.value + ': distinguish beta-thalassemia trait from iron deficiency'
                       : 'Non-regenerative anemia with iron-restricted erythropoiesis',
        explanation: 'Marrow output is not appropriately increased (' + rpiText(m.rpi, r) + ') with ' +
          (m.retheLow ? 'iron-restricted reticulocyte hemoglobin (Ret-He ' + retheT + ', below ' + limitTxt(R, 'rethe', 'lo', 'pg') + ')' : 'microcytic indices') + ' and MCV ' + x.mcv.toFixed(0) + ' fL.',
        secondary: secondary,
        steps: [
          step('First-line', 'Serum ferritin + transferrin saturation (TSAT = iron / TIBC)', ferr + ' supports absolute iron deficiency. In inflammation/CKD, ferritin below 100 ng/mL with TSAT below ' + r.tsatLow.value + '% suggests iron restriction (WHO 2020: below 70 ug/L with inflammation).'),
          step('First-line', 'CRP or ESR', 'Prevents false reassurance from an acute-phase rise in ferritin.'),
          step(thal ? 'High priority' : 'Conditional', 'Hemoglobin HPLC / capillary electrophoresis (HbA2, HbF, variants)',
            thal ? 'Mentzer ' + f1(m.mentzer) + ' (below ' + r.mentzerBelow.value + '), Sehgal ' + Math.round(m.sehgal) + ' (' + (m.sehgal < r.sehgalBelow.value ? 'below ' : 'at or above ') + r.sehgalBelow.value + '): quantify HbA2 (above ' + r.hba2Above.value + '% supports beta-thalassemia trait). Iron deficiency can lower HbA2, so repeat after repletion if borderline.'
                 : 'Order if Mentzer below ' + r.mentzerBelow.value + ', microcytosis fails to respond to iron, or regional/family history suggests thalassemia or HbE.'),
          step('Etiology', 'Evaluate the source of blood or iron loss', 'Menstrual history, occult GI loss (FIT / bidirectional endoscopy in men and post-menopausal women), celiac screen, diet.')
        ], sources: thal ? ['mentzer1973', 'sehgal2015', 'ryan2010'] : ['brugnara2006', 'camaschella2015', 'who2020'] };
    }

    // 5. Non-regenerative normocytic / macrocytic
    var severeLow = m.arc < r.arcSevereBelow.value && (x.irf === null || x.irf < r.irfSevereBelow.value);
    var others = [m.isLeukopenic ? 'WBC ' + f1(x.wbc) : null, m.isThrombocytopenic ? 'platelets ' + x.plt.toFixed(0) : null].filter(Boolean);
    var countsKnown = x.wbc !== null && x.plt !== null;
    var shape = m.isMacrocytic ? 'macrocytic' : 'normocytic';
    return { id: severeLow ? 'severe_reticulocytopenia' : (m.isMacrocytic ? 'nonregen_macrocytic' : 'nonregen_normocytic'),
      tone: severeLow ? 'critical' : 'info',
      rule: severeLow ? 'ARC below ' + r.arcSevereBelow.value + ' x10^9/L' + (x.irf !== null ? ' and IRF below ' + r.irfSevereBelow.value + '%' : '') : 'RPI below ' + f1(r.rpiRegenAtLeast.value) + ', Ret-He not low, MCV not low',
      category: severeLow ? 'Severe reticulocytopenia (ARC below ' + r.arcSevereBelow.value + ' x10^9/L)' : 'Non-regenerative ' + shape + ' pattern',
      headline: severeLow ? 'Severely reduced erythropoiesis: rule out aplastic anemia, PRCA or marrow infiltration' + (others.length ? ' (with ' + m.lowLines.slice(1).join(' and ') + ')' : '')
                          : 'Non-regenerative ' + shape + ' anemia with normal/unknown cellular iron',
      explanation: 'Red-cell production is inadequate (' + rpiText(m.rpi, r) + '; ' + arcT + ') with ' + shape + ' MCV ' + x.mcv.toFixed(0) + ' fL' + (x.rethe !== null ? ' and Ret-He ' + retheT + ' (not low)' : '') + '.' +
        (severeLow ? (countsKnown ? (others.length ? ' Other cytopenias present: ' + others.join(', ') + ' x10^9/L.' : ' WBC and platelets are not low, which favours pure red-cell aplasia over aplastic anemia.') : ' Enter WBC and platelets to assess for bi- or pancytopenia.') : ''),
      secondary: secondary,
      steps: [
        step('First-line', 'Vitamin B12 and serum folate', 'Essential in macrocytic or normocytic mixed deficiency; add methylmalonic acid / homocysteine if borderline.'),
        step('First-line', 'Renal function (creatinine, eGFR) and thyroid function (TSH, free T4)', 'Evaluates EPO-deficient CKD anemia and hypothyroidism.'),
        step('First-line', 'Iron studies (ferritin, TSAT) + peripheral blood smear', 'Rules out masked combined iron + B12 deficiency and checks for dysplasia, blasts or rouleaux.'),
        step(severeLow ? 'Urgent hematology' : 'Escalation', 'Bone marrow aspirate and trephine biopsy + parvovirus B19 PCR',
          severeLow ? 'ARC ' + f1(m.arc) + ' x10^9/L is below ' + r.arcSevereBelow.value + ' (severe aplastic anaemia reticulocyte criterion). Urgently evaluate for aplastic anemia, pure red-cell aplasia, or leukemic/myelophthisic infiltration.'
                    : 'Indicated if bicytopenia/pancytopenia is present or the non-invasive work-up is unrevealing.')
      ], sources: severeLow ? ['killick2016'] : [] };
  }

  // ---------------------------------------------------------------- pitfalls
  var PITFALLS = [
    { id: 'ferritin_acute_phase', title: 'Inflammation masks iron deficiency (ferritin is an acute-phase reactant)', source: 'camaschella2015',
      body: 'In infection, CKD, autoimmune flares or malignancy, hepcidin surges and serum ferritin rises. A "normal" ferritin up to 70-100 ng/mL does not exclude iron deficiency in inflamed patients.',
      safeguard: 'Order transferrin saturation (TSAT below 20% supports iron-restricted erythropoiesis) + CRP/ESR, and check Ret-He, which reflects iron incorporation over the last 1-2 days.',
      when: function (x, m, T) { return m.rpi < T.pitfallTriggers.ferritinAcutePhase.rpiBelow && (m.isMicrocytic || m.retheLow); } },
    { id: 'thal_trait', title: 'Beta-thalassemia trait vs. iron deficiency', source: 'sehgal2015',
      body: 'Both present with microcytic hypochromic indices and low Ret-He. Prolonged empiric iron in a thalassemia carrier causes iatrogenic iron overload.',
      safeguard: 'Check RBC count, Mentzer index (MCV/RBC below 13 favours trait) and Sehgal index (MCV^2/RBC below 972 favours trait). Confirm with Hb HPLC (HbA2 above 3.5%).',
      when: function (x, m, T) { return m.isMicrocytic || (m.mentzer !== null && m.mentzer < T.pitfallTriggers.thalTrait.mentzerBelow); } },
    { id: 'mixed_b12_iron', title: 'Mixed nutritional deficiency can give a falsely normal MCV', source: null,
      body: 'Combined iron deficiency (microcytic) and B12 or folate deficiency (macrocytic) can average out to a normal MCV with a hypoproliferative RPI.',
      safeguard: 'Check RDW-CV (raised in mixed deficiency) and the peripheral smear for a dimorphic red-cell population and hypersegmented neutrophils.',
      when: function (x, m, T) { return m.isAnemic && !m.isMicrocytic && !m.isMacrocytic && m.rpi < T.rules.rpiHypoBelow.value && (x.rdw === null || m.rdwHigh); } },
    { id: 'transfusion_sepsis', title: 'Recent transfusion, CKD and acute sepsis (hepcidin blockade)', source: 'brugnara2006',
      body: 'Transfusion within 4-12 weeks masks endogenous MCV, HbA2 and Ret-He. Acute sepsis can lower Ret-He within about 48 hours while mature-cell MCV stays normal.',
      safeguard: 'Confirm 90-day transfusion history before interpreting CBC or HPLC; in normocytic anemia with low Ret-He, suspect acute functional iron restriction.',
      when: function (x, m, T) { return m.isAnemic && ((!m.isMicrocytic && m.retheLow) || m.rpi < T.pitfallTriggers.transfusionSepsis.rpiBelow); } },
    { id: 'early_treatment', title: 'Early treatment window (48-72 h after iron, B12, folate or EPO)', source: 'buttarello2008',
      body: 'Within 48-72 hours of effective treatment, immature reticulocytes surge (raised IRF) and Ret-He normalizes days before Hb, MCV or RPI rise.',
      safeguard: 'Check whether hematinic therapy was started in the past 7 days before reading a high IRF as dysplasia.',
      when: function (x, m, T) { return m.irfHigh && m.rpi < T.pitfallTriggers.earlyTreatment.rpiBelow; } }
  ];

  // ---------------------------------------------------------------- public API
  function normalizeInput(input) {
    var keys = ['hb', 'hct', 'mcv', 'retic', 'rbc', 'rethe', 'irf', 'wbc', 'plt', 'rdw'];
    var x = { group: input && input.group };
    keys.forEach(function (k) { x[k] = num(input ? input[k] : null); });
    return x;
  }

  function evaluate(input, options) {
    var opt = options || {};
    var T = opt.thresholds || DEFAULT_THRESHOLDS;
    if (!T) throw new Error('RetEngine: thresholds not loaded');
    var x = normalizeInput(input);
    var G = T.groups[x.group];
    var base = { engineVersion: ENGINE_VERSION, thresholdsVersion: T.version, input: x,
      options: { anemiaDefinition: opt.anemiaDefinition === 'who2024' ? 'who2024' : 'lab', crcMode: opt.crcMode === 'groupAdjusted' ? 'groupAdjusted' : 'standard45', units: opt.units === 'si' ? 'si' : 'conventional' } };
    if (!G) { base.valid = false; base.status = 'unknown_group'; return base; }
    var R = resolveRanges(x.group, opt.labRanges, T);
    base.group = { id: x.group, label: G.label };
    base.ranges = R;
    if (G.unsupported) { base.valid = false; base.status = 'unsupported_group';
      base.pattern = { id: 'withheld_unsupported_group', tone: 'warning', category: 'Interpretation withheld: age group not supported',
        headline: 'No WHO cutoff for infants under 6 months', explanation: 'The physiological Hb nadir makes adult rules unsafe. Use your laboratory\'s age-specific intervals and pediatric hematology advice.', secondary: null, steps: [], sources: ['who2024'] };
      return base; }
    var v = validate(x, T);
    if (v.missing.length || v.errors.length) { base.valid = false; base.status = v.missing.length ? 'missing_core' : 'out_of_bounds'; base.validation = v; return base; }

    var use = tracker(R);
    var m = computeMetrics(x, G, R, use, base.options, T);
    var pattern = classify(x, G, m, R, base.options, T);
    var pitfalls = pattern.id === 'withheld_preanalytical' ? [] : PITFALLS.filter(function (p) { return p.when(x, m, T); }).map(function (p) {
      return { id: p.id, title: p.title, body: p.body, safeguard: p.safeguard, source: p.source };
    });
    // Ranges shown next to the inputs are also "used"; flag every entered value checked against a fallback.
    ['hb', 'hct', 'mcv', 'retic', 'rbc', 'rethe', 'irf', 'rdw', 'wbc', 'plt'].forEach(function (p) {
      if (x[p] !== null) { if (R[p].lo !== null) use.used[p + '.lo'] = use.used[p + '.lo'] || R[p].loSource; if (R[p].hi !== null) use.used[p + '.hi'] = use.used[p + '.hi'] || R[p].hiSource; }
    });
    var fromFallback = Object.keys(use.used).filter(function (k) { return use.used[k] === 'fallback'; }).sort();

    base.valid = true; base.status = 'ok';
    base.metrics = {
      crc: m.crc, rpi: m.rpi, rpiBand: m.rpiBand, maturationDays: m.matCont, maturationBandDays: m.matBand, maturationBandLabel: m.matBandLabel,
      crcNormHct: m.normHct, impliedMchc: m.impliedMchc, arc: m.arc, rbcEstimated: m.rbcEstimated, mentzer: m.mentzer, sehgal: m.sehgal,
      rpiZone: zone(m.rpi, T.rules)
    };
    base.flags = {
      anemic: m.isAnemic, anemicByLab: m.anemicByLab, anemicByWho2024: m.anemicByWho, lowHct: m.lowHct, critical: m.critical,
      microcytic: m.isMicrocytic, macrocytic: m.isMacrocytic, retheLow: m.retheLow, irfHigh: m.irfHigh, rdwHigh: m.rdwHigh,
      leukopenia: m.isLeukopenic, thrombocytopenia: m.isThrombocytopenic, cytopenia: m.cytopenia, mchcDiscordant: m.mchcDiscordant
    };
    base.anemia = { cutoffUsed: m.hbCutoffUsed, basis: m.hbCutoffBasis, whoCutoff: m.whoHbCutoff, labLower: m.labHbLower,
      definitionsDisagree: m.labHbLower !== null && m.anemicByLab !== m.anemicByWho };
    base.severity = severity(x, G, m, T);
    base.pattern = pattern;
    base.pitfalls = pitfalls;
    base.rangesFromFallback = fromFallback;
    return base;
  }

  function setDefaultThresholds(t) { DEFAULT_THRESHOLDS = t; }

  return { ENGINE_VERSION: ENGINE_VERSION, evaluate: evaluate, resolveRanges: resolveRanges, setDefaultThresholds: setDefaultThresholds,
    PATTERN_IDS: ['withheld_preanalytical', 'withheld_unsupported_group', 'nonanemic_reticulocytosis', 'nonanemic_iron_restricted', 'nonanemic_thal_suspect',
      'nonanemic_steady_state', 'regenerative_rpi', 'regenerative_arc', 'early_regenerative_surge', 'ineffective_erythropoiesis', 'nonregen_iron_restricted',
      'nonregen_thal_suspect', 'severe_reticulocytopenia', 'nonregen_normocytic', 'nonregen_macrocytic'] };
}));
