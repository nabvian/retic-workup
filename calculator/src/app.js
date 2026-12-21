/* Reticulocyte & Anemia Workup — page script (UI only; all clinical logic is in the engine script).
 * Copyright 2026 DAS Holding. Apache-2.0. */
(function () {
  'use strict';
  var T = window.RET_THRESHOLDS, E = window.RetEngine;
  var CFG = window.APP_CONFIG || {};
  var VERSION = window.RET_APP_VERSION || '';
  var $ = function (id) { return document.getElementById(id); };
  var STORE_KEY = 'retic-workup.labProfiles.v1';
  var TERMS_VERSION = '2026-12-20';

  // ------------------------------------------------------------------ parameters & units
  var ROWS = [
    { p: 'hb', name: 'Hemoglobin', core: true }, { p: 'hct', name: 'Hematocrit', core: true }, { p: 'mcv', name: 'MCV', core: true },
    { p: 'retic', name: 'Reticulocytes', core: true }, { p: 'rbc', name: 'RBC', core: true },
    { p: 'arc', name: 'ARC (calculated)', computed: true },
    { group: 'Optional: analyzer and other cell lines' },
    { p: 'rethe', name: 'Ret-He' }, { p: 'irf', name: 'IRF' }, { p: 'rdw', name: 'RDW-CV' }, { p: 'wbc', name: 'WBC' }, { p: 'plt', name: 'Platelets' }
  ];
  var GROUP_PARAMS = ['hb', 'hct', 'rbc', 'mcv', 'wbc', 'plt']; // saved per patient group
  var RU = window.RetUnits, RR = window.RetReport;
  function rowUnitOf(p) { return state.rowUnit[p] || RU.canonicalId(p); }
  function si() { return state.units === 'si'; }
  function unit(p) { var u = RU.get(p, rowUnitOf(p)); return u ? u.label : ''; }
  function fmtNum(x) {
    if (x === null || x === undefined || !isFinite(x)) return '';
    var a = Math.abs(x), d = a >= 1000 ? 0 : a >= 100 ? 1 : a >= 10 ? 2 : 3;
    return String(Number(x.toFixed(d)));
  }
  function toDisp(p, v) { if (v === null || v === undefined) return ''; return fmtNum(RU.fromCanonical(p, v, rowUnitOf(p))); }
  function fromDisp(p, raw) {
    var n = RU.parseNumber(raw); if (n === null) return null;
    var id = rowUnitOf(p);
    if (p === 'hct' && id === 'L/L' && n > 1.2) return n; // typed as % while the row says L/L
    return RU.toCanonical(p, n, id);
  }
  function fmtU(p, v) { return v === null || v === undefined ? '—' : toDisp(p, v) + ' ' + unit(p); }

  var PRESETS = {
    ida:             { label: 'Iron deficiency', v: { hb: 8.8, hct: 26.0, mcv: 72.0, retic: 2.2, rbc: 4.10, rethe: 20.5, irf: 10.5 } },
    thal:            { label: 'Thal trait', v: { hb: 10.4, hct: 32.0, mcv: 64.0, retic: 2.8, rbc: 5.65, rethe: 21.0, irf: 12.0 } },
    basic_lab:       { label: 'Basic CBC only', v: { hb: 8.5, hct: 25.0, mcv: 71.0, retic: 1.8, rbc: 3.90 } },
    aiha:            { label: 'AIHA', v: { hb: 7.8, hct: 24.0, mcv: 108.0, retic: 18.5, rbc: 2.30, rethe: 33.0, irf: 34.0 } },
    post_tx:         { label: 'Post-treatment', v: { hb: 8.9, hct: 27.0, mcv: 76.0, retic: 4.2, rbc: 3.80, rethe: 30.5, irf: 28.5 } },
    sepsis:          { label: 'Sepsis', v: { hb: 9.6, hct: 29.0, mcv: 88.0, retic: 1.9, rbc: 3.30, rethe: 24.0, irf: 13.5 } },
    mds:             { label: 'MDS', v: { hb: 8.2, hct: 25.0, mcv: 104.0, retic: 1.6, rbc: 2.40, rethe: 31.5, irf: 24.5 } },
    aplasia:         { label: 'Aplasia', v: { hb: 6.8, hct: 20.5, mcv: 101, retic: 0.2, rbc: 2.0, wbc: 1.9, plt: 18 } },
    critical_hct:    { label: 'Critical Hct', v: { hb: 4.1, hct: 12.0, mcv: 68.0, retic: 1.5, rbc: 1.85, rethe: 18.5, irf: 14.0 } },
    cold_agglutinin: { label: 'Cold agglutinin', v: { hb: 9.5, hct: 19.0, mcv: 118.0, retic: 6.5, rbc: 1.60, rethe: 32.0, irf: 22.0 } }
  };
  var PATTERN_LABELS = {
    withheld_preanalytical: 'Pre-analytical problem (indices unreliable)',
    nonanemic_reticulocytosis: 'Reticulocytosis without anemia',
    nonanemic_iron_restricted: 'Iron-restricted erythropoiesis without anemia',
    nonanemic_thal_suspect: 'Microcytosis without anemia: thalassemia trait',
    nonanemic_steady_state: 'Normal / steady state',
    regenerative_rpi: 'Regenerative (hemolysis or bleeding)', regenerative_arc: 'Regenerative (hemolysis or bleeding)',
    early_regenerative_surge: 'Early response to treatment',
    ineffective_erythropoiesis: 'Ineffective erythropoiesis (B12/folate, MDS)',
    nonregen_iron_restricted: 'Non-regenerative, iron-restricted (iron deficiency / inflammation)',
    nonregen_thal_suspect: 'Thalassemia trait (with or without iron deficiency)',
    severe_reticulocytopenia: 'Marrow failure / aplasia / PRCA / infiltration',
    nonregen_normocytic: 'Non-regenerative normocytic (CKD, inflammation, endocrine, mixed)',
    nonregen_macrocytic: 'Non-regenerative macrocytic (B12/folate, liver, drugs, MDS)'
  };

  // ------------------------------------------------------------------ state
  var state = { group: 'female', units: 'conventional', anemiaDefinition: 'lab', crcMode: 'standard45',
    values: {}, ranges: {}, rangeOrigin: {}, rowUnit: {}, preset: null, agree: null, buildHash: null, result: null, store: null,
    cases: [], caseIdx: null };
  ROWS.forEach(function (r) { if (r.p) { state.values[r.p] = null; state.ranges[r.p] = [null, null]; state.rangeOrigin[r.p] = [null, null]; } });
  state.rowUnit = RU.defaults('conventional');

  // ------------------------------------------------------------------ lab profiles (browser only)
  function newProfile(name) { return { id: 'p' + Date.now().toString(36) + Math.floor(Math.random() * 1e4), name: name || 'My laboratory', analyzer: '', updated: new Date().toISOString(), common: {}, groups: {} }; }
  function loadStore() {
    var s = null;
    try { s = JSON.parse(localStorage.getItem(STORE_KEY) || 'null'); } catch (e) { s = null; }
    if (!s || !Array.isArray(s.profiles) || !s.profiles.length) { var p = newProfile('My laboratory'); s = { version: 1, active: p.id, profiles: [p] }; }
    if (!s.profiles.some(function (p) { return p.id === s.active; })) s.active = s.profiles[0].id;
    return s;
  }
  function saveStore() { try { localStorage.setItem(STORE_KEY, JSON.stringify(state.store)); return true; } catch (e) { return false; } }
  function activeProfile() { var s = state.store; return s.profiles.filter(function (p) { return p.id === s.active; })[0]; }
  function cleanRange(r) { if (!Array.isArray(r)) return [null, null]; return [typeof r[0] === 'number' && isFinite(r[0]) ? r[0] : null, typeof r[1] === 'number' && isFinite(r[1]) ? r[1] : null]; }
  function rangesFromProfile() {
    var pr = activeProfile(), g = (pr.groups && pr.groups[state.group]) || {};
    ROWS.forEach(function (r) {
      if (!r.p) return;
      var v = GROUP_PARAMS.indexOf(r.p) >= 0 ? (g[r.p] || (pr.common || {})[r.p]) : (pr.common || {})[r.p];
      state.ranges[r.p] = cleanRange(v);
      state.rangeOrigin[r.p] = [state.ranges[r.p][0] !== null ? 'profile' : null, state.ranges[r.p][1] !== null ? 'profile' : null];
    });
    overlayCaseRanges();
  }

  // ------------------------------------------------------------------ build controls
  function buildControls() {
    var gs = $('group-select');
    Object.keys(T.groups).forEach(function (k) { var o = document.createElement('option'); o.value = k; o.textContent = T.groups[k].label; gs.appendChild(o); });
    gs.value = state.group;
    var pb = $('presets');
    Object.keys(PRESETS).forEach(function (k) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'preset'; b.textContent = PRESETS[k].label; b.dataset.preset = k;
      b.addEventListener('click', function () { loadPreset(k); }); pb.appendChild(b);
    });
    var tb = $('input-rows');
    ROWS.forEach(function (r) {
      var tr = document.createElement('tr');
      if (r.group) { tr.className = 'group'; tr.innerHTML = '<td colspan="6">' + r.group + '</td>'; tb.appendChild(tr); return; }
      if (r.computed) tr.className = 'computed';
      var valCell = r.computed ? '<span class="computed-val" id="v-' + r.p + '">—</span>'
        : '<input id="v-' + r.p + '" inputmode="decimal" autocomplete="off" aria-label="' + r.name + ' value">';
      tr.innerHTML = '<td class="pname">' + r.name + (r.core ? '' : '') + '</td><td>' + valCell + '</td><td class="unit"><select class="unit-sel" id="u-' + r.p + '" aria-label="' + r.name + ' unit"></select></td>' +
        '<td><input class="rng" id="lo-' + r.p + '" inputmode="decimal" autocomplete="off" aria-label="' + r.name + ' lab lower limit"></td>' +
        '<td><input class="rng" id="hi-' + r.p + '" inputmode="decimal" autocomplete="off" aria-label="' + r.name + ' lab upper limit"></td>' +
        '<td><span class="tag" id="tag-' + r.p + '"></span></td>';
      tr.id = 'row-' + r.p;
      tb.appendChild(tr);
      var sel = $('u-' + r.p);
      RU.list(r.p).forEach(function (u) { var o = document.createElement('option'); o.value = u.id; o.textContent = u.label; sel.appendChild(o); });
      sel.addEventListener('change', function (e) { state.rowUnit[r.p] = e.target.value; writeInputs(); run(); });
      if (!r.computed) $('v-' + r.p).addEventListener('input', function (e) { state.values[r.p] = fromDisp(r.p, e.target.value); state.preset = null; syncPresets(); noteEdit(r.p); run(); });
      ['lo', 'hi'].forEach(function (b, i) {
        $(b + '-' + r.p).addEventListener('input', function (e) { state.ranges[r.p][i] = fromDisp(r.p, e.target.value); state.rangeOrigin[r.p][i] = state.ranges[r.p][i] === null ? null : 'manual'; noteEdit(r.p); $('range-msg').textContent = 'Ranges changed (not saved to the profile yet).'; run(); });
      });
    });
    var fp = $('fb-pattern');
    var o0 = document.createElement('option'); o0.value = ''; o0.textContent = 'Same as the tool'; fp.appendChild(o0);
    var seen = {};
    Object.keys(PATTERN_LABELS).forEach(function (k) { var l = PATTERN_LABELS[k]; if (seen[l]) return; seen[l] = 1; var o = document.createElement('option'); o.value = k; o.textContent = l; fp.appendChild(o); });
    var oo = document.createElement('option'); oo.value = 'other'; oo.textContent = 'Other (explain below)'; fp.appendChild(oo);
  }

  function fillProfileSelect() {
    var sel = $('profile-select'); sel.innerHTML = '';
    state.store.profiles.forEach(function (p) { var o = document.createElement('option'); o.value = p.id; o.textContent = p.name + (p.analyzer ? ', ' + p.analyzer : ''); sel.appendChild(o); });
    sel.value = state.store.active;
  }

  function writeInputs() {
    var fb = E.resolveRanges(state.group, {}, T);
    ROWS.forEach(function (r) {
      if (!r.p) return;
      $('u-' + r.p).value = rowUnitOf(r.p);
      var trow = $('row-' + r.p); if (trow) trow.classList.toggle('from-report', !!(curCase() && curCase().extracted.indexOf(r.p) >= 0));
      if (!r.computed) $('v-' + r.p).value = toDisp(r.p, state.values[r.p]);
      ['lo', 'hi'].forEach(function (b, i) {
        var el = $(b + '-' + r.p);
        el.value = toDisp(r.p, state.ranges[r.p][i]);
        var f = fb[r.p][b];
        el.placeholder = f === null || f === undefined ? '' : toDisp(r.p, f);
      });
    });
  }

  function syncPresets() { document.querySelectorAll('.preset').forEach(function (b) { b.classList.toggle('on', b.dataset.preset === state.preset); }); }
  function loadPreset(k) {
    leaveCase();
    ROWS.forEach(function (r) { if (r.p && !r.computed) state.values[r.p] = null; });
    var v = PRESETS[k].v; Object.keys(v).forEach(function (p) { state.values[p] = v[p]; });
    state.preset = k; syncPresets(); writeInputs(); run();
  }
  function setSeg(onId, offIds) { $(onId).classList.add('on'); offIds.forEach(function (i) { $(i).classList.remove('on'); }); }

  // ------------------------------------------------------------------ evaluate & render
  function run() {
    var input = { group: state.group }; Object.keys(state.values).forEach(function (k) { input[k] = state.values[k]; });
    var labRanges = {}; Object.keys(state.ranges).forEach(function (k) { labRanges[k] = state.ranges[k].slice(); });
    var r = E.evaluate(input, { labRanges: labRanges, anemiaDefinition: state.anemiaDefinition, crcMode: state.crcMode, units: state.units });
    state.result = r; state.labRanges = labRanges;
    render(r); updateSend();
  }

  function tagFor(p, R) {
    var fb = E.resolveRanges(state.group, {}, T)[p];
    var need = [], got = 0;
    if (fb.lo !== null) need.push(0); if (fb.hi !== null) need.push(1);
    if (!need.length) need = [0, 1];
    need.forEach(function (i) { if (state.ranges[p][i] !== null) got++; });
    var el = $('tag-' + p);
    var fromReport = (state.rangeOrigin[p] || []).indexOf('report') >= 0;
    if (got === need.length && fromReport) { el.className = 'tag tag-report'; el.textContent = 'Report'; }
    else if (got === need.length) { el.className = 'tag tag-lab'; el.textContent = 'Your lab'; }
    else if (got > 0) { el.className = 'tag tag-partial'; el.textContent = 'Part lab'; }
    else { el.className = 'tag tag-fallback'; el.textContent = 'Fallback'; }
  }

  var PNAME = { hb: 'Hb', hct: 'Hct', mcv: 'MCV', retic: 'Retic %', rbc: 'RBC', arc: 'ARC', rethe: 'Ret-He', irf: 'IRF', rdw: 'RDW-CV', wbc: 'WBC', plt: 'Platelets' };

  function render(r) {
    ROWS.forEach(function (row) { if (row.p) tagFor(row.p); });
    document.querySelectorAll('table.inputs input').forEach(function (el) { el.classList.remove('bad'); });
    var val = $('validation'); val.classList.add('hidden'); val.innerHTML = '';
    $('v-arc').textContent = r.valid ? toDisp('arc', r.metrics.arc) : '—';

    if (!r.valid) {
      var msg = '';
      if (r.status === 'missing_core') msg = 'Enter ' + r.validation.missing.map(function (k) { return PNAME[k]; }).join(', ') + ' to calculate.';
      if (r.status === 'out_of_bounds') {
        msg = r.validation.errors.map(function (e) { $('v-' + e.field) && $('v-' + e.field).classList.add('bad'); return PNAME[e.field] + ' ' + fmtU(e.field, e.value) + ' is outside the plausible range (' + toDisp(e.field, e.min) + '–' + toDisp(e.field, e.max) + ' ' + unit(e.field) + '). Check the value and units.'; }).join('<br>');
      }
      if (msg) { val.innerHTML = msg; val.classList.remove('hidden'); }
    }
    renderReview();
    var p = r.pattern;
    var card = $('result-card');
    card.className = 'card result tone-' + (p ? p.tone : 'info');
    var cc = curCase();
    if (cc && cc.status === 'review') {
      card.className = 'card result reviewing';
      $('r-pill').textContent = 'Review needed';
      $('r-category').textContent = 'Check the values read from the report';
      $('r-headline').textContent = 'Compare each value, unit and range with "' + cc.name + '", correct anything that is wrong, choose the patient group, then press "Values checked: calculate".';
      $('r-expl').textContent = 'The result is shown only after you have checked the values.'; $('r-rule').textContent = '—'; $('r-cites').innerHTML = '';
      $('r-secondary').classList.add('hidden'); $('r-cyto').classList.add('hidden');
      clearOutputs(); return;
    }
    if (!p) {
      $('r-pill').textContent = 'Waiting for values';
      $('r-category').textContent = r.status === 'out_of_bounds' ? 'Check the highlighted values' : 'Enter the core values';
      $('r-headline').textContent = 'Hemoglobin, hematocrit, MCV and reticulocyte % are required. RBC and the optional values refine the result.';
      $('r-expl').textContent = ''; $('r-rule').textContent = '—'; $('r-cites').innerHTML = '';
      $('r-secondary').classList.add('hidden'); $('r-cyto').classList.add('hidden');
      clearOutputs(); return;
    }
    var zoneTxt = { hypo: 'Hypoproliferative', borderline: 'Borderline output', regen: 'Regenerative' };
    var pill;
    if (!r.valid || p.id.indexOf('withheld') === 0) pill = 'Interpretation withheld';
    else if (!r.flags.anemic) pill = 'Not anemic';
    else pill = zoneTxt[r.metrics.rpiZone] + ' · ' + (r.flags.microcytic ? 'Microcytic' : r.flags.macrocytic ? 'Macrocytic' : 'Normocytic');
    $('r-pill').textContent = pill;
    $('r-category').textContent = p.category;
    $('r-headline').textContent = p.headline;
    $('r-expl').textContent = displayText(p.explanation);
    var sec = $('r-secondary');
    if (p.secondary) { sec.textContent = displayText(p.secondary); sec.className = 'callout' + (/alert/i.test(p.secondary) ? ' warn' : ''); }
    else sec.className = 'callout hidden';
    var cy = $('r-cyto'), cyt = [];
    if (r.valid && r.flags.critical) cyt.push('Critical anemia (tool alert): Hb below ' + toDisp('hb', T.rules.criticalHbBelow.value) + ' ' + unit('hb') + ' or Hct below ' + T.rules.criticalHctBelow.value + '%. Treat as urgent.');
    if (r.valid && r.flags.cytopenia) cyt.push(r.flags.cytopenia.charAt(0).toUpperCase() + r.flags.cytopenia.slice(1) + ': ' + [r.flags.anemic ? 'anemia' : null, r.flags.leukopenia ? 'leukopenia' : null, r.flags.thrombocytopenia ? 'thrombocytopenia' : null].filter(Boolean).join(', ') + ' (below the lower limits used). Review the smear and consider hematology referral.');
    if (cyt.length) { cy.innerHTML = cyt.join('<br>'); cy.classList.remove('hidden'); } else cy.classList.add('hidden');
    $('r-rule').textContent = p.rule || '—';
    var srcIds = (p.sources || []).slice();
    if (r.valid && srcIds.indexOf('hillman1969') < 0 && p.id !== 'withheld_preanalytical') srcIds.push('hillman1969');
    if (srcIds.indexOf('who2024') < 0) srcIds.push('who2024');
    $('r-cites').innerHTML = srcIds.map(function (id) { var s = T.sources[id]; return s && s.url ? '<a href="' + s.url + '" target="_blank" rel="noopener">' + esc(s.short) + ' ↗</a>' : ''; }).join('');

    if (!r.valid) { clearOutputs(); renderSteps(p.steps); return; }
    var m = r.metrics;
    $('t-rpi').textContent = m.rpi.toFixed(2);
    var b = $('t-rpi-b');
    if (!r.flags.anemic) { b.className = 'badge b-ok'; b.textContent = 'Not used: not anemic'; }
    else if (r.flags.mchcDiscordant) { b.className = 'badge b-hypo'; b.textContent = 'Unreliable: re-run sample'; }
    else { b.className = 'badge b-' + m.rpiZone; b.textContent = { hypo: 'Hypo (< ' + T.rules.rpiHypoBelow.value.toFixed(1) + ')', borderline: 'Borderline (' + T.rules.rpiHypoBelow.value.toFixed(1) + '–' + (T.rules.rpiRegenAtLeast.value - 0.01).toFixed(2) + ')', regen: 'Regenerative (≥ ' + T.rules.rpiRegenAtLeast.value.toFixed(1) + ')' }[m.rpiZone]; }
    $('t-rpi-s').textContent = 'Maturation ' + m.maturationDays.toFixed(2) + ' d · banded table ' + m.rpiBand.toFixed(2);
    $('t-crc').textContent = m.crc.toFixed(2) + '%';
    $('t-crc-s').textContent = 'Normal Hct ' + m.crcNormHct + '% · implied MCHC ' + m.impliedMchc.toFixed(1) + ' g/dL' + (r.flags.mchcDiscordant ? ' (implausible)' : '');
    $('t-arc').textContent = m.arc.toFixed(1);
    var ar = r.ranges.arc;
    $('t-arc-s').textContent = (m.rbcEstimated !== null ? 'RBC estimated from Hct/MCV · ' : 'From RBC · ') + 'range ' + (ar.lo === null ? '?' : ar.lo) + '–' + (ar.hi === null ? '?' : ar.hi) + (ar.loSource === 'lab' && ar.hiSource === 'lab' ? ' (your lab)' : ' (fallback)');
    if (m.mentzer !== null) {
      $('t-ms').textContent = m.mentzer.toFixed(1) + ' / ' + Math.round(m.sehgal);
      var mz = m.mentzer < T.rules.mentzerBelow.value, sg = m.sehgal < T.rules.sehgalBelow.value;
      $('t-ms-s').textContent = r.flags.microcytic ? (mz && sg ? 'Both favour thal trait (< 13 / < 972)' : !mz && !sg ? 'Both favour iron deficiency (≥ 13 / ≥ 972)' : 'Indices disagree: Mentzer ' + (mz ? 'favours trait' : 'favours IDA') + ', Sehgal ' + (sg ? 'favours trait' : 'favours IDA'))
        : 'Interpreted only when microcytic';
    } else { $('t-ms').textContent = 'Enter RBC'; $('t-ms-s').textContent = 'Needs the measured RBC count'; }

    $('sev-text').textContent = displayText(r.severity.text);
    var a = r.anemia;
    $('sev-cmp').textContent = (r.ranges.hb.loSource === 'lab' ? 'Lab limit ' : 'Fallback limit ') + (a.labLower === null ? '—' : toDisp('hb', a.labLower)) + ' vs WHO 2024 cutoff ' + toDisp('hb', a.whoCutoff) + ' ' + unit('hb');
    var sn = $('sev-note');
    if (r.ranges.hb.loSource !== 'lab') { sn.textContent = "Your lab's Hb lower limit is not entered, so the fallback (equal to the WHO 2024 cutoff) was used."; sn.classList.remove('hidden'); }
    else if (a.definitionsDisagree) { sn.textContent = "Your lab's lower limit and the WHO 2024 cutoff disagree for this Hb. This result uses " + (a.basis === 'lab' ? "your lab's lower limit" : 'the WHO 2024 cutoff') + '; switch "Anemia defined by" to compare.'; sn.classList.remove('hidden'); }
    else sn.classList.add('hidden');

    var fbn = $('fallback-note');
    if (r.rangesFromFallback.length) {
      var byP = {};
      r.rangesFromFallback.forEach(function (k) { var pp = k.split('.')[0]; byP[pp] = true; });
      $('fallback-text').innerHTML = '<strong>Fallback reference values were used for ' + Object.keys(byP).length + ' parameter' + (Object.keys(byP).length === 1 ? '' : 's') + ':</strong> ' + Object.keys(byP).map(function (pp) {
        var R0 = r.ranges[pp], lo = R0.loSource === 'fallback' && R0.lo !== null ? toDisp(pp, R0.lo) : (R0.lo === null ? '' : toDisp(pp, R0.lo) + '*'), hi = R0.hiSource === 'fallback' && R0.hi !== null ? toDisp(pp, R0.hi) : (R0.hi === null ? '' : toDisp(pp, R0.hi) + '*');
        return esc(PNAME[pp]) + ' ' + (lo || '…') + '–' + (hi || '…') + ' ' + esc(unit(pp));
      }).join(' · ') + '. Enter your laboratory\'s reference intervals in the Lab low / Lab high columns for results that match your lab. (* = your lab\'s value)';
      fbn.classList.remove('hidden');
    } else fbn.classList.add('hidden');

    renderSteps(p.steps);
    var pits = r.pitfalls || [];
    $('pit-count').textContent = pits.length;
    $('pitfalls').innerHTML = pits.length ? pits.map(function (x) {
      var s = x.source && T.sources[x.source];
      return '<div class="pit"><div class="pt">' + esc(x.title) + '</div><p>' + esc(x.body) + '</p><p><strong>Check:</strong> ' + esc(x.safeguard) + '</p>' +
        (s && s.url ? '<a class="small" href="' + s.url + '" target="_blank" rel="noopener">' + esc(s.short) + ' ↗</a>' : '<span class="small muted">General haematology principle; no single primary source cited.</span>') + '</div>';
    }).join('') : '<p class="small muted">No pitfall is triggered by these values.</p>';
  }

  function renderSteps(steps) {
    $('steps').innerHTML = (steps || []).map(function (s) {
      var c = /STAT|urgent|high priority/i.test(s.priority) ? 'urgent' : /clinical check|medication|pre-analytical|routine|preventive/i.test(s.priority) ? 'check' : /conditional|if untreated|escalation|follow-up/i.test(s.priority) ? 'cond' : '';
      return '<li><div><div class="st">' + esc(displayText(s.title)) + '</div><div class="sd">' + esc(displayText(s.detail)) + '</div></div><span class="prio ' + c + '">' + esc(s.priority) + '</span></li>';
    }).join('');
  }
  function clearOutputs() {
    ['t-rpi', 't-crc', 't-arc', 't-ms'].forEach(function (i) { $(i).textContent = '—'; });
    ['t-rpi-s', 't-crc-s', 't-arc-s', 't-ms-s', 'sev-cmp'].forEach(function (i) { $(i).textContent = ''; });
    $('t-rpi-b').className = 'badge'; $('t-rpi-b').textContent = '';
    $('sev-text').textContent = '—'; $('sev-note').classList.add('hidden'); $('fallback-note').classList.add('hidden');
    $('pit-count').textContent = '0'; $('pitfalls').innerHTML = ''; $('steps').innerHTML = '';
  }
  function displayText(t) { return String(t || '').replace(/x10\^9\/L/g, '×10⁹/L').replace(/x10\^6\/uL/g, '×10⁶/µL').replace(/\bug\/L/g, 'µg/L').replace(/>=/g, '≥').replace(/ 37 C /g, ' 37 °C '); }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }

  // ------------------------------------------------------------------ methods panel (built from thresholds.json)
  function buildMethods() {
    var r = T.rules, src = function (id) { var s = T.sources[id]; return s ? (s.url ? '<a href="' + s.url + '" target="_blank" rel="noopener">' + esc(s.short) + '</a>' : esc(s.short)) : ''; };
    var rows = Object.keys(r).filter(function (k) { return typeof r[k].value === 'number'; }).map(function (k) {
      var x = r[k]; return '<tr><td class="mono">' + k + '</td><td class="mono">' + x.value + (x.unit ? ' ' + esc(x.unit) : '') + '</td><td><span class="kind kind-' + x.kind + '">' + x.kind.replace('_', ' ') + '</span></td><td>' + (x.source ? src(x.source) : '') + '</td><td>' + esc(x.note || '') + '</td></tr>';
    }).join('');
    var g = Object.keys(T.groups).filter(function (k) { return !T.groups[k].unsupported; }).map(function (k) {
      var x = T.groups[k]; return '<tr><td>' + esc(x.label) + '</td><td class="mono">&lt; ' + x.whoHbCutoff.toFixed(1) + '</td><td class="mono">' + x.whoModerateBelow.toFixed(1) + '–' + (x.whoHbCutoff - 0.1).toFixed(1) + '</td><td class="mono">' + x.whoSevereBelow.toFixed(1) + '–' + (x.whoModerateBelow - 0.1).toFixed(1) + '</td><td class="mono">&lt; ' + x.whoSevereBelow.toFixed(1) + '</td></tr>';
    }).join('');
    var repo = CFG.repoUrl || '#';
    $('methods').innerHTML =
      '<p class="small">Every number below comes from <span class="mono">engine/thresholds.json</span>. Full write-up: <a href="' + repo + '/blob/main/METHODS.md" target="_blank" rel="noopener">METHODS.md</a> · <a href="' + repo + '/blob/main/SOURCES.md" target="_blank" rel="noopener">SOURCES.md</a>.</p>' +
      '<h4>Formulas</h4><div class="formula">Corrected retic (CRC, %) = retic % × Hct / normal Hct (45%, or the group value when "Group-adjusted")\n' +
      'Maturation time (days)   = max(1.0, min(2.5, 1.0 + 0.05 × (45 − Hct)))   [Hillman 1969 anchors 45/35/25/15% → 1.0/1.5/2.0/2.5 d]\n' +
      'RPI                      = CRC / maturation time   (banded table shown for comparison)\n' +
      'ARC (×10⁹/L)             = retic % / 100 × RBC (×10¹²/L) × 1000   (RBC ≈ Hct × 10 / MCV if not entered)\n' +
      'Implied MCHC (g/dL)      = Hb / Hct × 100   (outside ' + r.impliedMchcMin.value + '–' + r.impliedMchcMax.value + ': interpretation withheld)\n' +
      'Mentzer index            = MCV / RBC        (< ' + r.mentzerBelow.value + ' favours thalassemia trait)\n' +
      'Sehgal index             = MCV² / RBC       (< ' + r.sehgalBelow.value + ' favours thalassemia trait)</div>' +
      '<h4>Reference ranges</h4><p class="small">Your laboratory\'s ranges (the Lab low / Lab high columns) are used for every in-range or out-of-range decision: anemia (by default), microcytosis/macrocytosis, Ret-He, IRF, RDW-CV, ARC, WBC, platelets and the RBC upper limit. Blank boxes fall back to generic values, and the result lists each fallback used. ' + esc(T.fallbackRanges.byGroupSource) + '</p>' +
      '<h4>WHO 2024 Hb cutoffs and severity (g/dL) — ' + src('who2024') + ', Table 3</h4><div style="overflow-x:auto"><table class="ref"><tr><th>Group</th><th>Anemia</th><th>Mild</th><th>Moderate</th><th>Severe</th></tr>' + g + '</table></div>' +
      '<h4>Decision thresholds</h4><p class="small"><span class="kind kind-definition">definition</span> published criterion · <span class="kind kind-method">method</span> part of a published formula · <span class="kind kind-tool_convention">tool convention</span> a choice made by this tool, open for review · <span class="kind kind-plausibility">plausibility</span> data-entry check.</p>' +
      '<div style="overflow-x:auto"><table class="ref"><tr><th>Rule</th><th>Value</th><th>Kind</th><th>Source</th><th>Note</th></tr>' + rows + '</table></div>' +
      '<h4>Sources</h4><ol class="small">' + Object.keys(T.sources).filter(function (k) { return T.sources[k].url; }).map(function (k) { var s = T.sources[k]; return '<li>' + esc(s.citation) + ' <a href="' + s.url + '" target="_blank" rel="noopener">link</a></li>'; }).join('') + '</ol>' +
      '<h4>Build</h4><p class="small">Engine ' + E.ENGINE_VERSION + ' · thresholds ' + T.version + ' · SHA-256 of the engine script (the fingerprint clinicians sign off): <span class="fingerprint" id="m-hash">computing…</span></p>' +
      '<p class="small muted">Formula-level correctness is not clinical validation. No accuracy or outcome data exist yet for the pattern classifier.</p>';
  }

  // ------------------------------------------------------------------ summary, print
  function summaryText() {
    var r = state.result; if (!r) return '';
    var L = [];
    L.push('Reticulocyte & Anemia Workup v' + VERSION + ' (engine ' + E.ENGINE_VERSION + ', thresholds ' + T.version + ', build ' + (state.buildHash ? state.buildHash.slice(0, 12) : '?') + ')');
    L.push('Patient group: ' + T.groups[state.group].label + ' · lab profile: ' + activeProfile().name + ' · anemia by ' + (state.anemiaDefinition === 'lab' ? 'lab lower limit' : 'WHO 2024 cutoff'));
    var sc = curCase(); if (sc) L.push('Values read from a lab report (' + METHOD_LABEL[sc.method] + ') and checked by the clinician' + (sc.corrected.length ? '; corrected: ' + sc.corrected.map(function (p) { return PNAME[p]; }).join(', ') : '') + '. Values below are shown in the report\'s units; calculation used the tool\'s units.');
    L.push('');
    L.push('Inputs (value · range used · source):');
    ROWS.forEach(function (row) {
      if (!row.p) return;
      var v = row.p === 'arc' ? (r.valid ? r.metrics.arc : null) : state.values[row.p];
      if (v === null || v === undefined) return;
      var R = r.ranges && r.ranges[row.p];
      var rng = R ? (R.lo === null ? '' : toDisp(row.p, R.lo)) + '–' + (R.hi === null ? '' : toDisp(row.p, R.hi)) : '';
      var srcTxt = R ? (R.loSource === 'lab' && R.hiSource === 'lab' ? 'lab' : (R.loSource === 'lab' || R.hiSource === 'lab' ? 'part lab' : 'fallback')) : '';
      L.push('  ' + row.name + ': ' + toDisp(row.p, v) + ' ' + unit(row.p) + ' · ' + rng + ' · ' + srcTxt);
    });
    L.push('');
    if (r.pattern) { L.push('Pattern: ' + r.pattern.category); L.push(displayText(r.pattern.headline)); L.push(displayText(r.pattern.explanation)); if (r.pattern.secondary) L.push(displayText(r.pattern.secondary)); L.push('Rule: ' + (r.pattern.rule || '—')); }
    if (r.valid) {
      L.push('RPI ' + r.metrics.rpi.toFixed(2) + ' · CRC ' + r.metrics.crc.toFixed(2) + '% · ARC ' + r.metrics.arc.toFixed(1) + ' ×10⁹/L' + (r.metrics.mentzer !== null ? ' · Mentzer ' + r.metrics.mentzer.toFixed(1) + ' · Sehgal ' + Math.round(r.metrics.sehgal) : ''));
      L.push('Severity: ' + displayText(r.severity.text));
      if (r.rangesFromFallback.length) L.push('Fallback ranges used: ' + r.rangesFromFallback.join(', '));
    }
    if (r.pattern && r.pattern.steps.length) { L.push(''); L.push('Suggested next tests:'); r.pattern.steps.forEach(function (s, i) { L.push('  ' + (i + 1) + '. [' + s.priority + '] ' + s.title); }); }
    if (r.pitfalls && r.pitfalls.length) { L.push(''); L.push('Pitfalls: ' + r.pitfalls.map(function (p) { return p.title; }).join('; ')); }
    L.push('');
    L.push('Educational calculation aid for licensed clinicians; not a diagnosis. Not clinically validated.');
    return L.join('\n');
  }
  function copySummary() {
    var t = summaryText(), msg = $('copy-msg');
    var done = function () { msg.textContent = 'Summary copied.'; setTimeout(function () { msg.textContent = ''; }, 2500); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(t).then(done, fallback); else fallback();
    function fallback() { var ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); done(); } catch (e) { msg.textContent = 'Copy failed: select the text manually.'; } ta.remove(); }
  }
  window.addEventListener('beforeprint', function () {
    $('pitfalls-panel').open = true;
    $('print-meta').textContent = new Date().toLocaleString() + ' · ' + T.groups[state.group].label + ' · lab profile: ' + activeProfile().name + ' · build ' + (state.buildHash || '').slice(0, 12) + ' · educational aid, not a diagnosis';
  });

  // ------------------------------------------------------------------ fingerprint
  function computeHash() {
    try {
      var el = $('engine-script'); if (!el || !window.crypto || !crypto.subtle) return;
      crypto.subtle.digest('SHA-256', new TextEncoder().encode(el.textContent.replace(/\r\n/g, '\n'))).then(function (buf) {
        state.buildHash = Array.prototype.map.call(new Uint8Array(buf), function (b) { return b.toString(16).padStart(2, '0'); }).join('');
        $('foot-hash').textContent = state.buildHash.slice(0, 12); var mh = $('m-hash'); if (mh) mh.textContent = state.buildHash;
        var ls = $('link-signoff'); ls.href = (CFG.signoffPage || 'signoff.html') + '#build=' + state.buildHash;
      });
    } catch (e) { /* no fingerprint in this context */ }
  }

  // ------------------------------------------------------------------ feedback
  var ID_PATTERNS = [
    { re: /[^\s@]+@[^\s@]+\.[a-z]{2,}/i, why: 'an email address' },
    { re: /\b\d{4}\s?\d{4}\s?\d{4}\b/, why: 'a 12-digit number (looks like an ID number)' },
    { re: /(?:\+?\d[\d\s-]{8,}\d)/, why: 'a long number (phone or ID?)' },
    { re: /\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/, why: 'a date' },
    { re: /\b(MRN|UHID|IPD|OPD|CR\s?No|IP\s?No|reg(istration)?\.?\s?no|patient\s+name|DOB|date\s+of\s+birth|aadhaa?r|bed\s?no|ward)\b/i, why: 'an identifier keyword' }
  ];
  function findIdentifiers() {
    var hits = [];
    [['fb-dx', 'Final diagnosis'], ['fb-comment', 'Why'], ['fb-country', 'Country']].forEach(function (f) {
      var v = $(f[0]).value; ID_PATTERNS.forEach(function (p) { if (p.re.test(v)) hits.push(f[1] + ' contains ' + p.why); });
    });
    return hits;
  }
  var tsToken = '', tsLoaded = false;
  function setupTurnstile() {
    if (!CFG.feedbackUrl || !CFG.turnstileSiteKey || tsLoaded) return;
    tsLoaded = true;
    window.onRetTurnstile = function () { window.turnstile.render('#ts-box', { sitekey: CFG.turnstileSiteKey, callback: function (t) { tsToken = t; updateSend(); }, 'expired-callback': function () { tsToken = ''; updateSend(); } }); };
    var sc = document.createElement('script'); sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=onRetTurnstile'; sc.async = true; document.head.appendChild(sc);
  }
  function canSend() { var cc = curCase(); return state.result && state.result.status === 'ok' && !(cc && cc.status === 'review') && state.agree !== null && $('fb-c1').checked && $('fb-c2').checked; }
  function updateSend() {
    $('fb-send').disabled = !canSend() || (CFG.feedbackUrl && CFG.turnstileSiteKey && !tsToken);
    $('fb-download').disabled = !canSend();
  }
  function buildPayload() {
    var r = state.result, values = {}, rs = {};
    Object.keys(state.values).forEach(function (k) { if (state.values[k] !== null) values[k] = state.values[k]; });
    Object.keys(r.ranges).forEach(function (k) { rs[k] = { lo: r.ranges[k].lo, hi: r.ranges[k].hi, loSource: r.ranges[k].loSource, hiSource: r.ranges[k].hiSource }; });
    var pr = activeProfile();
    return {
      schema: 'retic-feedback/1',
      clientSubmittedAt: new Date().toISOString(),
      engine: { appVersion: VERSION, engineVersion: E.ENGINE_VERSION, thresholdsVersion: T.version, buildHash: state.buildHash },
      case: { group: state.group, units: 'conventional', values: values, labRanges: state.labRanges, rangesResolved: rs,
        options: { anemiaDefinition: state.anemiaDefinition, crcMode: state.crcMode }, preset: state.preset, analyzer: pr.analyzer || null, input: inputMeta() },
      result: { patternId: r.pattern.id, category: r.pattern.category, rule: r.pattern.rule, severity: r.severity.id,
        metrics: r.metrics, flags: r.flags, pitfalls: r.pitfalls.map(function (p) { return p.id; }), rangesFromFallback: r.rangesFromFallback },
      verdict: { agree: state.agree, suggestedPatternId: $('fb-pattern').value || null, finalDiagnosis: $('fb-dx').value.trim() || null,
        confirmedBy: $('fb-confirm').value || null, comment: $('fb-comment').value.trim() || null },
      reviewer: { role: $('fb-role').value || null, country: $('fb-country').value.trim() || null, contactEmail: $('fb-email').value.trim() || null },
      consent: { noIdentifiers: true, termsAccepted: true, termsVersion: TERMS_VERSION },
      turnstileToken: tsToken || undefined
    };
  }
  function fbMsg(t, cls) { var m = $('fb-msg'); m.textContent = t; m.className = 'fb-msg' + (cls ? ' ' + cls : ''); }
  function checkBeforeSend() {
    if (!canSend()) { fbMsg('Choose Agree or Disagree and tick both boxes.', 'err'); return false; }
    var hits = findIdentifiers();
    if (hits.length) { fbMsg('Remove possible identifiers first: ' + hits.join('; ') + '.', 'err'); return false; }
    var em = $('fb-email').value.trim();
    if (em && !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(em)) { fbMsg('The follow-up email does not look valid.', 'err'); return false; }
    return true;
  }
  function sendFeedback() {
    if (!checkBeforeSend()) return;
    if (!CFG.feedbackUrl) { fbMsg('No feedback server is set up for this copy of the tool. Use "Save as file" and send the file to the maintainer.', 'err'); return; }
    var btn = $('fb-send'); btn.disabled = true; fbMsg('Sending…');
    fetch(CFG.feedbackUrl, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(buildPayload()), credentials: 'omit', referrerPolicy: 'no-referrer' })
      .then(function (res) { return res.json().catch(function () { return {}; }).then(function (j) { if (!res.ok || j.ok === false) throw new Error(j.error || ('Request failed (' + res.status + ')')); return j; }); })
      .then(function (j) {
        fbMsg('Thank you. Feedback received (reference ' + (j.id || '').slice(0, 8) + ').' + (j.serverAgrees === false ? ' Note: the server re-calculated a different result for these values; the maintainer will check.' : ''), 'ok');
        $('fb-dx').value = ''; $('fb-comment').value = ''; $('fb-c1').checked = false;
        if (window.turnstile) { try { window.turnstile.reset(); } catch (e) { /* ignore */ } } tsToken = '';
        updateSend();
      })
      .catch(function (e) { fbMsg(e.message, 'err'); updateSend(); });
  }
  function downloadFeedback() {
    if (!checkBeforeSend()) return;
    var p = buildPayload(); delete p.turnstileToken;
    var blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'retic-feedback-' + new Date().toISOString().replace(/[:.]/g, '-') + '.json';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    fbMsg('Saved. Send the file to the maintainer listed in the repository README.', 'ok');
  }

  // ------------------------------------------------------------------ profile editor
  function openProfiles() { var p = activeProfile(); $('pm-name').value = p.name; $('pm-analyzer').value = p.analyzer || ''; $('pm-msg').textContent = ''; renderProfileTable(); $('profile-modal').classList.remove('hidden'); }
  function renderProfileTable() {
    var p = activeProfile(), gs = Object.keys(T.groups).filter(function (k) { return !T.groups[k].unsupported; });
    var fmt = function (r, k) { return r && (r[0] !== null || r[1] !== null) ? (r[0] === null ? '' : r[0]) + '–' + (r[1] === null ? '' : r[1]) : '<span class="muted">—</span>'; };
    var h = '<tr><th>Saved range (conventional units)</th>' + gs.map(function (g) { return '<th>' + esc(T.groups[g].label.split('(')[0]) + '</th>'; }).join('') + '</tr>';
    GROUP_PARAMS.forEach(function (k) { h += '<tr><td>' + PNAME[k] + '</td>' + gs.map(function (g) { return '<td class="mono">' + fmt(((p.groups || {})[g] || {})[k] || (p.common || {})[k]) + '</td>'; }).join('') + '</tr>'; });
    ['retic', 'arc', 'rethe', 'irf', 'rdw'].forEach(function (k) { h += '<tr><td>' + PNAME[k] + ' (all groups)</td><td class="mono" colspan="' + gs.length + '">' + fmt((p.common || {})[k]) + '</td></tr>'; });
    $('pm-table').innerHTML = h;
  }
  function saveRangesToProfile() {
    var p = activeProfile(); p.groups = p.groups || {}; p.common = p.common || {};
    var g = p.groups[state.group] = p.groups[state.group] || {};
    ROWS.forEach(function (r) {
      if (!r.p) return; var v = state.ranges[r.p];
      var target = GROUP_PARAMS.indexOf(r.p) >= 0 ? g : p.common;
      if (v[0] === null && v[1] === null) delete target[r.p]; else target[r.p] = [v[0], v[1]];
    });
    p.updated = new Date().toISOString();
    $('range-msg').textContent = saveStore() ? 'Saved to "' + p.name + '" for ' + T.groups[state.group].label.split('(')[0].trim() + '.' : 'Could not save: this browser blocks local storage. Export the profile instead.';
  }
  function bindProfileEditor() {
    $('btn-profile-edit').addEventListener('click', openProfiles);
    $('pm-close').addEventListener('click', function () { $('profile-modal').classList.add('hidden'); });
    $('profile-modal').addEventListener('click', function (e) { if (e.target.id === 'profile-modal') $('profile-modal').classList.add('hidden'); });
    $('pm-save').addEventListener('click', function () { var p = activeProfile(); p.name = $('pm-name').value.trim() || p.name; p.analyzer = $('pm-analyzer').value.trim(); p.updated = new Date().toISOString(); saveStore(); fillProfileSelect(); $('pm-msg').textContent = 'Saved.'; });
    $('pm-new').addEventListener('click', function () { var p = newProfile('New laboratory'); state.store.profiles.push(p); state.store.active = p.id; saveStore(); fillProfileSelect(); onProfileChange(); openProfiles(); });
    $('pm-delete').addEventListener('click', function () {
      if (state.store.profiles.length === 1) { $('pm-msg').textContent = 'This is the only profile. Create another before deleting it.'; return; }
      var id = state.store.active; state.store.profiles = state.store.profiles.filter(function (p) { return p.id !== id; }); state.store.active = state.store.profiles[0].id;
      saveStore(); fillProfileSelect(); onProfileChange(); openProfiles(); $('pm-msg').textContent = 'Profile deleted from this browser.';
    });
    $('pm-export').addEventListener('click', function () {
      var p = activeProfile(); var out = { schema: 'retic-workup-lab-profile/1', exportedAt: new Date().toISOString(), units: 'conventional', profile: p };
      var blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json' }); var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'lab-profile-' + p.name.replace(/[^A-Za-z0-9 _-]/g, '').trim().replace(/\s+/g, '-') + '.json'; document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 300);
    });
    $('pm-import').addEventListener('change', function (e) {
      var f = e.target.files[0]; if (!f) return; var rd = new FileReader();
      rd.onload = function () {
        try {
          var j = JSON.parse(rd.result), p = j.profile || j;
          if (!p || typeof p.name !== 'string') throw new Error('not a lab profile');
          var clean = newProfile(p.name.slice(0, 80)); clean.analyzer = String(p.analyzer || '').slice(0, 80);
          Object.keys(p.common || {}).forEach(function (k) { if (U[k]) clean.common[k] = cleanRange(p.common[k]); });
          Object.keys(p.groups || {}).forEach(function (g) { if (!T.groups[g]) return; clean.groups[g] = {}; Object.keys(p.groups[g] || {}).forEach(function (k) { if (U[k]) clean.groups[g][k] = cleanRange(p.groups[g][k]); }); });
          state.store.profiles.push(clean); state.store.active = clean.id; saveStore(); fillProfileSelect(); onProfileChange(); openProfiles(); $('pm-msg').textContent = 'Imported "' + clean.name + '".';
        } catch (err) { $('pm-msg').textContent = 'Could not import: ' + err.message + '.'; }
        e.target.value = '';
      };
      rd.readAsText(f);
    });
  }
  function onProfileChange() { rangesFromProfile(); writeInputs(); $('range-msg').textContent = ''; run(); }

  // ------------------------------------------------------------------ lab reports: read, review, then calculate
  // Reports are read in this browser. File contents, names and source lines stay in memory and are never sent.
  var METHOD_LABEL = { paste: 'pasted text', text: 'text file', csv: 'CSV', hl7: 'HL7 v2', fhir: 'FHIR', pdf: 'PDF text', 'pdf-ocr': 'scanned PDF (OCR)', image: 'photo (OCR)' };
  var ENGINE_P = ['hb', 'hct', 'mcv', 'retic', 'rbc', 'arc', 'rethe', 'irf', 'rdw', 'wbc', 'plt'];
  function curCase() { return state.caseIdx === null ? null : state.cases[state.caseIdx] || null; }

  function overlayCaseRanges() {
    var c = curCase(); if (!c) return;
    Object.keys(c.ranges).forEach(function (p) {
      if (!state.ranges[p]) return;
      [0, 1].forEach(function (i) { var v = c.ranges[p][i]; if (v !== null && v !== undefined) { state.ranges[p][i] = v; state.rangeOrigin[p][i] = c.rangeOriginEdited && c.rangeOriginEdited[p + i] ? 'manual' : 'report'; } });
    });
  }
  // Copy edits back into the case and remember which extracted values the clinician changed.
  function noteEdit(p) {
    var c = curCase(); if (!c) return;
    c.values[p] = state.values[p];
    c.ranges[p] = state.ranges[p].slice();
    c.rangeOriginEdited = c.rangeOriginEdited || {};
    [0, 1].forEach(function (i) { if (state.rangeOrigin[p][i] === 'manual') c.rangeOriginEdited[p + i] = true; });
    var ex = c.parsed.items[p];
    if (ex) {
      var changed = !near(state.values[p], ex.canonical.value) || !near(state.ranges[p][0], ex.canonical.lo) || !near(state.ranges[p][1], ex.canonical.hi);
      var i = c.corrected.indexOf(p);
      if (changed && i < 0) c.corrected.push(p); else if (!changed && i >= 0) c.corrected.splice(i, 1);
    } else if (state.values[p] !== null && c.added.indexOf(p) < 0) c.added.push(p);
    renderCases();
  }
  function near(a, b) { if (a === null || a === undefined) return b === null || b === undefined; if (b === null || b === undefined) return false; return Math.abs(a - b) <= Math.max(1e-6, Math.abs(b) * 1e-6); }

  function addCase(name, method, text) {
    var parsed;
    try { parsed = RR.parse(text, { method: method }); } catch (e) { return { error: 'Could not read ' + name + ': ' + e.message }; }
    var n = Object.keys(parsed.items).filter(function (p) { return ENGINE_P.indexOf(p) >= 0; }).length;
    if (!n) return { error: 'No reticulocyte or CBC values found in ' + name + '.' };
    var c = { id: 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), name: name, method: method === 'paste' && parsed.kind !== 'text' ? parsed.kind : method,
      status: 'review', parsed: parsed, group: parsed.patient.group && !T.groups[parsed.patient.group].unsupported ? parsed.patient.group : (parsed.patient.group || state.group),
      values: {}, ranges: {}, rowUnit: {}, extracted: [], corrected: [], added: [], result: null };
    ENGINE_P.forEach(function (p) {
      var it = parsed.items[p];
      c.values[p] = it ? it.canonical.value : null;
      c.ranges[p] = it ? [it.canonical.lo, it.canonical.hi] : [null, null];
      if (it) { c.extracted.push(p); if (it.unit) c.rowUnit[p] = it.unit; }
    });
    state.cases.push(c);
    return { case: c, index: state.cases.length - 1 };
  }

  function showCase(i) {
    if (i === null || !state.cases[i]) return;
    state.caseIdx = i; state.preset = null; syncPresets();
    var c = state.cases[i];
    state.group = c.group || state.group; $('group-select').value = state.group;
    ROWS.forEach(function (r) { if (r.p && !r.computed) state.values[r.p] = c.values[r.p] === undefined ? null : c.values[r.p]; });
    state.rowUnit = RU.defaults(state.units);
    Object.keys(c.rowUnit).forEach(function (p) { state.rowUnit[p] = c.rowUnit[p]; });
    rangesFromProfile(); // profile ranges, then the report's ranges on top
    writeInputs(); renderCases(); run();
    if (c.status === 'review') { var rv = $('review'); if (rv.scrollIntoView) rv.scrollIntoView({ block: 'nearest' }); }
  }
  function leaveCase() { if (state.caseIdx !== null) { state.caseIdx = null; renderCases(); renderReview(); } }

  function confirmCase() {
    var c = curCase(); if (!c) return;
    if ($('btn-confirm').disabled) return;
    c.status = 'confirmed'; c.confirmedAt = new Date().toISOString(); c.group = state.group;
    run(); c.result = summaryOf(state.result); renderCases();
  }
  function discardCase() {
    var i = state.caseIdx; if (i === null) return;
    state.cases.splice(i, 1); state.caseIdx = null;
    if (state.cases.length) showCase(Math.min(i, state.cases.length - 1));
    else { ROWS.forEach(function (r) { if (r.p && !r.computed) state.values[r.p] = null; }); rangesFromProfile(); writeInputs(); renderCases(); run(); }
  }
  function summaryOf(r) {
    if (!r || !r.pattern) return null;
    return { patternId: r.pattern.id, category: r.pattern.category, valid: r.valid, rpi: r.valid ? r.metrics.rpi : null, arc: r.valid ? r.metrics.arc : null,
      severity: r.valid ? r.severity.text : '', fallbacks: r.valid ? r.rangesFromFallback.length : null, pitfalls: r.valid ? r.pitfalls.length : 0 };
  }

  function renderReview() {
    var c = curCase(), box = $('review'), done = $('review-done');
    if (!c) { box.classList.add('hidden'); done.classList.add('hidden'); return; }
    if (c.status !== 'review') {
      box.classList.add('hidden'); done.classList.remove('hidden');
      done.innerHTML = 'Values from <strong>' + esc(c.name) + '</strong> (' + esc(METHOD_LABEL[c.method] || c.method) + ') checked by you' +
        (c.corrected.length ? ' · you corrected ' + c.corrected.map(function (p) { return PNAME[p]; }).join(', ') : '') +
        '. <button type="button" class="btn btn-sm btn-ghost" id="btn-reopen">Check again</button>';
      $('btn-reopen').onclick = function () { c.status = 'review'; run(); renderCases(); };
      return;
    }
    done.classList.add('hidden'); box.classList.remove('hidden');
    var P = c.parsed;
    $('rv-title').textContent = 'Check the values read from "' + c.name + '"';
    $('rv-method').textContent = METHOD_LABEL[c.method] || c.method;
    var g = T.groups[state.group];
    $('rv-group').innerHTML = '<strong>Patient group:</strong> ' + esc(g ? g.label : '—') + (P.patient.group ? ' (from the report' + (P.patient.ageMonths !== null ? ': age ' + ageText(P.patient.ageMonths) : '') + (P.patient.sex ? ', ' + P.patient.sex : '') + ')' : '') +
      (P.patient.groupNote ? ' · <span class="rv-note">' + esc(P.patient.groupNote) + '</span>' : '') + ' Change it in "Patient group" below if needed.';
    $('rv-checks').innerHTML = P.checks.map(function (x) { return '<div class="notice amber" style="margin:6px 0">' + esc(x.text) + '</div>'; }).join('');
    var ocrCase = c.method === 'image' || c.method === 'pdf-ocr';
    c.ticked = c.ticked || {};
    var needTick = function (p) { return ENGINE_P.indexOf(p) >= 0 && (ocrCase || P.items[p].confidence === 'low'); };
    var rows = '<tr><th>Checked</th><th>Parameter</th><th>As reported</th><th>Range on report</th><th>Used for calculation</th><th>Read</th><th>Line on the report</th></tr>';
    var keys = ENGINE_P.concat(['mch', 'mchc']).filter(function (p) { return P.items[p]; });
    keys.forEach(function (p) {
      var it = P.items[p], cu = RU.canonicalLabel(p), cv = it.canonical, edited = c.corrected.indexOf(p) >= 0;
      var used = ENGINE_P.indexOf(p) >= 0 ? (edited ? '<em>you edited it</em>' : fmtNum(cv.value) + ' ' + esc(cu) + (cv.lo !== null || cv.hi !== null ? ' <span class="muted">(' + (cv.lo === null ? '' : fmtNum(cv.lo)) + '–' + (cv.hi === null ? '' : fmtNum(cv.hi)) + ')</span>' : '')) : '<span class="muted">check only</span>';
      rows += '<tr><td>' + (needTick(p) ? '<input type="checkbox" class="rv-tick" data-p="' + p + '"' + (c.ticked[p] ? ' checked' : '') + ' aria-label="I checked ' + esc(PNAME[p]) + ' against the report">' : '') + '</td><td><strong>' + esc(PNAME[p] || p.toUpperCase()) + '</strong></td><td class="mono">' + esc(it.value) + ' ' + esc(it.unitText || (it.unitLabel ? '(' + it.unitLabel + '?)' : '')) + (it.flag ? ' <span class="muted">' + esc(it.flag) + '</span>' : '') + '</td>' +
        '<td class="mono">' + esc(it.rangeText || '—') + '</td><td class="mono">' + used + '</td>' +
        '<td title="' + esc(it.notes.join(' ')) + '"><span class="conf conf-' + it.confidence + '">' + it.confidence + '</span>' + shortNotes(it).map(function (n) { return '<div class="rv-note">' + esc(n) + '</div>'; }).join('') + '</td>' +
        '<td class="src" title="' + esc(it.line) + '">' + esc(it.line) + '</td></tr>';
    });
    $('rv-table').innerHTML = rows;
    Array.prototype.forEach.call(document.querySelectorAll('.rv-tick'), function (cb) { cb.onchange = function () { c.ticked[cb.dataset.p] = cb.checked; renderReview(); }; });
    var untick = keys.filter(function (p) { return needTick(p) && !c.ticked[p]; });
    var miss = P.missing.filter(function (p) { return state.values[p] === null; });
    var noRange = keys.filter(function (p) { return ENGINE_P.indexOf(p) >= 0 && !P.items[p].rangeText; });
    $('rv-missing').innerHTML = (miss.length ? '<div class="notice rose" style="margin-top:8px">Not found on the report: <strong>' + miss.map(function (p) { return PNAME[p]; }).join(', ') + '</strong>. Type ' + (miss.length > 1 ? 'them' : 'it') + ' in the table below.</div>' : '') +
      (noRange.length ? '<div class="small muted" style="margin-top:6px">No reference range on the report for ' + noRange.map(function (p) { return PNAME[p]; }).join(', ') + ': your saved lab profile or the fallback is used.</div>' : '');
    $('rv-missing').innerHTML += (ocrCase ? '<div class="notice amber" style="margin-top:8px">Read from a ' + (c.method === 'image' ? 'photo' : 'scan') + ' by text recognition (OCR). OCR can miss decimal points and confuse digits. Tick each value after checking it against the report.</div>'
      : untick.length ? '<div class="small" style="margin-top:6px">Tick the values marked "low" after checking them.</div>' : '') +
      (untick.length ? '<div class="small rv-note">Still to tick: ' + untick.map(function (p) { return PNAME[p]; }).join(', ') + '.</div>' : '');
    $('btn-confirm').disabled = miss.length > 0 || untick.length > 0;
  }
  // One short line per kind of note; the full text is in the cell's tooltip.
  function shortNotes(it) {
    var out = [], ns = it.notes.filter(function (n) { return !/^No reference range/.test(n); });
    var dec = ns.filter(function (n) { return /no decimal point/.test(n); });
    if (dec.length) out.push('OCR: decimal point restored' + (dec.length > 1 ? ' (value and range)' : '') + ' — check');
    ns.forEach(function (n) {
      if (/no decimal point/.test(n)) return;
      if (/^No unit/.test(n)) out.push('No unit on report: ' + (it.unitLabel || '?') + ' assumed');
      else if (/^Also found/.test(n)) out.push('Found more than once: first used');
      else out.push(n.length > 90 ? n.slice(0, 88) + '…' : n);
    });
    return out;
  }
  function ageText(m) { return m >= 24 ? Math.floor(m / 12) + ' y' : m + ' months'; }

  function renderCases() {
    var bar = $('cases-bar');
    if (!state.cases.length) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');
    $('case-chips').innerHTML = state.cases.map(function (c, i) {
      return '<button type="button" class="case-chip' + (i === state.caseIdx ? ' on' : '') + '" data-i="' + i + '" title="' + esc(c.name) + '"><span>' + (i + 1) + '</span><span class="nm">' + esc(c.name) + '</span>' +
        '<span class="st ' + (c.status === 'review' ? 'st-review">needs review' : 'st-done">checked') + '</span></button>';
    }).join('');
    Array.prototype.forEach.call(document.querySelectorAll('.case-chip'), function (b) { b.onclick = function () { showCase(+b.dataset.i); }; });
  }

  function batchRows() {
    return state.cases.map(function (c, i) {
      return { n: i + 1, name: c.name, method: METHOD_LABEL[c.method] || c.method, group: T.groups[c.group] ? T.groups[c.group].label : '', status: c.status === 'review' ? 'needs review' : 'checked',
        corrected: c.corrected.map(function (p) { return PNAME[p]; }).join(' '), r: c.status === 'review' ? null : c.result };
    });
  }
  function openBatch() {
    var rows = batchRows();
    var h = '<tr><th>#</th><th>Report</th><th>Read from</th><th>Patient group</th><th>Status</th><th>Pattern</th><th>RPI</th><th>ARC ×10⁹/L</th><th>Severity</th><th>Fallback ranges</th><th>You corrected</th></tr>';
    rows.forEach(function (x) {
      h += '<tr><td>' + x.n + '</td><td>' + esc(x.name) + '</td><td>' + esc(x.method) + '</td><td>' + esc(x.group) + '</td><td>' + esc(x.status) + '</td>' +
        (x.r ? '<td>' + esc(x.r.category) + '</td><td class="mono">' + (x.r.rpi === null ? '—' : x.r.rpi.toFixed(2)) + '</td><td class="mono">' + (x.r.arc === null ? '—' : x.r.arc.toFixed(1)) + '</td><td>' + esc(displayText(x.r.severity)) + '</td><td class="mono">' + (x.r.fallbacks === null ? '—' : x.r.fallbacks) + '</td>'
          : '<td colspan="5" class="muted">Open this report and check its values first.</td>') + '<td>' + esc(x.corrected || '—') + '</td></tr>';
    });
    $('bm-table').innerHTML = h; $('bm-msg').textContent = '';
    $('batch-modal').classList.remove('hidden');
  }
  function batchCsv() {
    var cell = function (v) { var s = v === null || v === undefined ? '' : String(v); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var L = [['n', 'report', 'read_from', 'patient_group', 'status', 'pattern_id', 'pattern', 'rpi', 'arc_x10e9_L', 'severity', 'fallback_ranges', 'corrected', 'build'].join(',')];
    batchRows().forEach(function (x) {
      L.push([x.n, x.name, x.method, x.group, x.status, x.r && x.r.patternId, x.r && x.r.category, x.r && x.r.rpi !== null ? x.r.rpi.toFixed(2) : '', x.r && x.r.arc !== null ? x.r.arc.toFixed(1) : '',
        x.r && displayText(x.r.severity), x.r && x.r.fallbacks, x.corrected, (state.buildHash || '').slice(0, 12)].map(cell).join(','));
    });
    return L.join('\r\n') + '\r\n';
  }

  function inputMeta() {
    var c = curCase();
    if (!c) return { method: 'manual' };
    var units = {}; c.extracted.forEach(function (p) { if (c.parsed.items[p].unit) units[p] = c.parsed.items[p].unit; });
    return { method: c.method, extractorVersion: RR.VERSION, extracted: c.extracted.slice(), corrected: c.corrected.slice(), added: c.added.slice(),
      reportUnits: units, inferredUnits: c.extracted.filter(function (p) { return c.parsed.items[p].unitSource === 'inferred'; }),
      consistencyWarnings: c.parsed.checks.length, lowConfidence: c.extracted.filter(function (p) { return c.parsed.items[p].confidence === 'low'; }), rangesOnReport: c.extracted.filter(function (p) { return !!c.parsed.items[p].rangeText; }) };
  }

  // ---- file reading (PDF and photos need the bundled readers in vendor/, loaded only when used)
  var VENDOR = (function () { try { return new URL('vendor/', document.baseURI).href; } catch (e) { return 'vendor/'; } }());
  var pdfjsP = null, ocrWorkerP = null;
  function needServer() { return location.protocol === 'file:'; }
  function loadPdfjs() {
    if (!pdfjsP) pdfjsP = import(VENDOR + 'pdfjs/pdf.min.mjs').then(function (m) { m.GlobalWorkerOptions.workerSrc = VENDOR + 'pdfjs/pdf.worker.min.mjs'; return m; });
    return pdfjsP;
  }
  function loadScript(src) { return new Promise(function (res, rej) { var s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = function () { rej(new Error('could not load ' + src)); }; document.head.appendChild(s); }); }
  function ocrWorker(progress) {
    if (!ocrWorkerP) ocrWorkerP = (window.Tesseract ? Promise.resolve() : loadScript(VENDOR + 'tesseract/tesseract.min.js')).then(function () {
      return window.Tesseract.createWorker('eng', 1, { workerPath: VENDOR + 'tesseract/worker.min.js', corePath: VENDOR + 'tesseract/core', langPath: VENDOR + 'tesseract/lang',
        gzip: true, workerBlobURL: false, logger: function (m) { if (progress && m.status === 'recognizing text') progress(Math.round(m.progress * 100)); } });
    });
    return ocrWorkerP;
  }
  function ocr(image, progress) {
    return ocrWorker(progress).then(function (w) { return w.recognize(image); }).then(function (r) { return r.data.text; });
  }
  // Rebuild text lines from a PDF page: group items by baseline, order by x, keep column gaps.
  function pdfLines(items) {
    var rows = [];
    items.forEach(function (it) {
      if (!it.str || !it.str.trim()) return;
      var x = it.transform[4], y = it.transform[5], h = Math.abs(it.height || it.transform[3] || 8);
      var row = rows.filter(function (r) { return Math.abs(r.y - y) <= Math.max(2, h * 0.45); })[0];
      if (!row) { row = { y: y, items: [] }; rows.push(row); }
      row.items.push({ x: x, w: it.width || 0, s: it.str });
    });
    rows.sort(function (a, b) { return b.y - a.y; });
    return rows.map(function (r) {
      r.items.sort(function (a, b) { return a.x - b.x; });
      var out = '', end = null;
      r.items.forEach(function (it) { if (end !== null) { var gap = it.x - end; out += gap > 6 ? '   ' : gap > 0.8 ? ' ' : ''; } out += it.s; end = it.x + it.w; });
      return out;
    }).join('\n');
  }
  function readPdf(file, progress) {
    return file.arrayBuffer().then(function (buf) { return loadPdfjs().then(function (pdfjs) { return pdfjs.getDocument({ data: new Uint8Array(buf), isEvalSupported: false }).promise; }); })
      .then(function (doc) {
        var texts = [], chain = Promise.resolve();
        for (var i = 1; i <= Math.min(doc.numPages, 10); i++) (function (n) {
          chain = chain.then(function () { return doc.getPage(n); }).then(function (pg) { return pg.getTextContent().then(function (tc) { texts.push(pdfLines(tc.items)); return pg; }); });
        }(i));
        return chain.then(function () {
          var text = texts.join('\n');
          if (text.replace(/\s/g, '').length > 40) return { text: text, method: 'pdf' };
          // scanned PDF: render pages and OCR them
          var ocrText = [], c2 = Promise.resolve();
          for (var j = 1; j <= Math.min(doc.numPages, 4); j++) (function (n) {
            c2 = c2.then(function () { return doc.getPage(n); }).then(function (pg) {
              var vp = pg.getViewport({ scale: 2.2 }), cv = document.createElement('canvas'); cv.width = vp.width; cv.height = vp.height;
              return pg.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise.then(function () { return ocr(cv, progress); }).then(function (t) { ocrText.push(t); });
            });
          }(j));
          return c2.then(function () { return { text: ocrText.join('\n'), method: 'pdf-ocr' }; });
        });
      });
  }
  function kindOf(file) {
    var n = file.name.toLowerCase();
    if (/\.pdf$/.test(n) || file.type === 'application/pdf') return 'pdf';
    if (/^image\//.test(file.type) || /\.(png|jpe?g|webp|bmp|gif|tiff?)$/.test(n)) return 'image';
    if (/\.hl7$/.test(n)) return 'hl7'; if (/\.json$/.test(n)) return 'fhir'; if (/\.(csv|tsv)$/.test(n)) return 'csv';
    return 'text';
  }
  function readFiles(files) {
    files = Array.prototype.slice.call(files || []);
    if (!files.length) return Promise.resolve();
    var msg = $('loader-msg'), firstNew = null, errors = [], chain = Promise.resolve();
    files.forEach(function (f, k) {
      chain = chain.then(function () {
        var kind = kindOf(f);
        msg.className = 'small'; msg.textContent = 'Reading ' + (k + 1) + ' of ' + files.length + ': ' + f.name + '…';
        var job;
        if ((kind === 'pdf' || kind === 'image') && needServer()) return Promise.reject(new Error(f.name + ': PDFs and photos can be read only when this page is opened from a web address (the hosted page, or a local server: python -m http.server in the folder). Text, CSV, HL7 and FHIR work here; or copy the text from the PDF and use Paste text.'));
        if (kind === 'pdf') job = readPdf(f, function (p) { msg.textContent = 'Reading ' + f.name + ' (OCR ' + p + '%)…'; });
        else if (kind === 'image') job = ocr(f, function (p) { msg.textContent = 'Reading ' + f.name + ' (OCR ' + p + '%)…'; }).then(function (t) { return { text: t, method: 'image' }; });
        else job = f.text().then(function (t) { return { text: t, method: kind }; });
        return job.then(function (res) {
          var out = addCase(f.name, res.method, res.text);
          if (out.error) errors.push(out.error); else if (firstNew === null) firstNew = out.index;
        });
      }).catch(function (e) { errors.push(e.message || String(e)); });
    });
    return chain.then(function () {
      if (ocrWorkerP) { ocrWorkerP.then(function (w) { w.terminate(); }); ocrWorkerP = null; }
      var ok = files.length - errors.length;
      msg.className = 'small' + (errors.length ? ' fb-msg err' : '');
      msg.textContent = (ok ? ok + ' report' + (ok === 1 ? '' : 's') + ' read. Check the values of each before its result is shown. ' : '') + errors.join(' ');
      if (firstNew !== null) showCase(firstNew);
    });
  }

  function bindReports() {
    var dz = $('dropzone'), fi = $('file-input');
    fi.addEventListener('change', function () { readFiles(fi.files).then(function () { fi.value = ''; }); });
    ['dragenter', 'dragover'].forEach(function (ev) { document.addEventListener(ev, function (e) { if (e.dataTransfer && Array.prototype.indexOf.call(e.dataTransfer.types || [], 'Files') >= 0) { e.preventDefault(); dz.classList.add('over'); } }); });
    ['dragleave', 'drop'].forEach(function (ev) { document.addEventListener(ev, function (e) { if (ev === 'dragleave' && e.relatedTarget) return; dz.classList.remove('over'); }); });
    document.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) { e.preventDefault(); readFiles(e.dataTransfer.files); } });
    $('btn-paste').onclick = function () { $('paste-box').classList.remove('hidden'); $('paste-text').focus(); };
    $('btn-paste-cancel').onclick = function () { $('paste-box').classList.add('hidden'); $('paste-text').value = ''; };
    $('btn-read-paste').onclick = function () {
      var t = $('paste-text').value; if (!t.trim()) return;
      var out = addCase('Pasted report ' + (state.cases.length + 1), 'paste', t);
      var msg = $('loader-msg');
      if (out.error) { msg.className = 'small fb-msg err'; msg.textContent = out.error; return; }
      $('paste-text').value = ''; $('paste-box').classList.add('hidden'); msg.className = 'small'; msg.textContent = 'Report read. Check its values below.';
      showCase(out.index);
    };
    $('btn-confirm').onclick = confirmCase;
    $('btn-discard').onclick = discardCase;
    $('btn-batch').onclick = openBatch;
    $('bm-close').onclick = function () { $('batch-modal').classList.add('hidden'); };
    $('batch-modal').addEventListener('click', function (e) { if (e.target.id === 'batch-modal') $('batch-modal').classList.add('hidden'); });
    $('bm-csv').onclick = function () {
      var blob = new Blob([batchCsv()], { type: 'text/csv' }), a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = 'retic-batch-' + new Date().toISOString().slice(0, 10) + '.csv'; document.body.appendChild(a); a.click(); setTimeout(function () { a.remove(); }, 300);
    };
    $('bm-copy').onclick = function () { var t = batchCsv(); if (navigator.clipboard) navigator.clipboard.writeText(t).then(function () { $('bm-msg').textContent = 'Copied.'; }); };
    $('btn-clear-cases').onclick = function () { state.cases = []; state.caseIdx = null; ROWS.forEach(function (r) { if (r.p && !r.computed) state.values[r.p] = null; }); rangesFromProfile(); writeInputs(); renderCases(); run(); $('loader-msg').textContent = 'All reports closed. Nothing was kept.'; };
  }

  // ------------------------------------------------------------------ wire up
  function init() {
    state.store = loadStore();
    buildControls(); fillProfileSelect(); bindProfileEditor(); buildMethods();
    $('repo-link').href = CFG.repoUrl || '#'; $('fb-terms').href = CFG.termsUrl || 'FEEDBACK_TERMS.html';
    $('group-select').addEventListener('change', function (e) { state.group = e.target.value; if (curCase()) curCase().group = state.group; rangesFromProfile(); writeInputs(); run(); });
    $('profile-select').addEventListener('change', function (e) { state.store.active = e.target.value; saveStore(); onProfileChange(); });
    $('u-conv').addEventListener('click', function () { state.units = 'conventional'; state.rowUnit = RU.defaults('conventional'); setSeg('u-conv', ['u-si']); writeInputs(); run(); });
    $('u-si').addEventListener('click', function () { state.units = 'si'; state.rowUnit = RU.defaults('si'); setSeg('u-si', ['u-conv']); writeInputs(); run(); });
    $('def-lab').addEventListener('click', function () { state.anemiaDefinition = 'lab'; setSeg('def-lab', ['def-who']); run(); });
    $('def-who').addEventListener('click', function () { state.anemiaDefinition = 'who2024'; setSeg('def-who', ['def-lab']); run(); });
    $('crc-45').addEventListener('click', function () { state.crcMode = 'standard45'; setSeg('crc-45', ['crc-grp']); run(); });
    $('crc-grp').addEventListener('click', function () { state.crcMode = 'groupAdjusted'; setSeg('crc-grp', ['crc-45']); run(); });
    $('btn-save-ranges').addEventListener('click', saveRangesToProfile);
    $('btn-clear-values').addEventListener('click', function () { leaveCase(); ROWS.forEach(function (r) { if (r.p && !r.computed) state.values[r.p] = null; }); state.preset = null; syncPresets(); rangesFromProfile(); writeInputs(); run(); });
    $('btn-hct-from-hb').addEventListener('click', function () { if (state.values.hb) { state.values.hct = Number((state.values.hb * 3).toFixed(1)); writeInputs(); run(); } });
    $('btn-copy').addEventListener('click', copySummary);
    $('btn-print').addEventListener('click', function () { window.print(); });
    $('fb-agree').addEventListener('click', function () { state.agree = true; setSeg('fb-agree', ['fb-disagree']); updateSend(); });
    $('fb-disagree').addEventListener('click', function () { state.agree = false; setSeg('fb-disagree', ['fb-agree']); updateSend(); });
    ['fb-c1', 'fb-c2'].forEach(function (id) { $(id).addEventListener('change', function () { updateSend(); if ($(id).checked) setupTurnstile(); }); });
    $('fb-send').addEventListener('click', sendFeedback);
    $('fb-download').addEventListener('click', downloadFeedback);
    rangesFromProfile();
    loadPreset('ida');
    computeHash();
    bindReports();
    window.RetApp = { state: state, run: run, loadPreset: loadPreset, summaryText: summaryText, buildPayload: buildPayload, findIdentifiers: findIdentifiers,
      readText: function (name, text, method) { return addCase(name, method || 'paste', text); }, confirmCase: confirmCase, showCase: showCase, batchRows: batchRows };
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
}());
