/*
 * Reticulocyte & Anemia Workup — units
 * Copyright 2026 DAS Holding. Licensed under the Apache License, Version 2.0.
 *
 * Every value and reference range is converted to ONE canonical unit per parameter before calculation:
 *   hb g/dL · hct % · mcv fL · rbc x10^6/uL · retic % · arc x10^9/L · rethe pg · irf % · rdw % · wbc x10^9/L · plt x10^9/L
 *   (check-only: mch pg · mchc g/dL)
 * A lab report can use any unit listed below; the page shows the report's own unit and converts.
 *
 *   RetUnits.find(param, unitText)            -> unit or null     (recognises spellings: g/dl, gm%, 10^9/L, 10*3/uL, lakhs/cumm, ...)
 *   RetUnits.toCanonical(param, value, unitId) / fromCanonical(param, value, unitId)
 *   RetUnits.infer(param, value)              -> [{unit, canonical}] units that give a plausible value, most likely first
 *   RetUnits.parseNumber('1,50,000')          -> 150000          (Indian and Western grouping, decimal comma)
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.RetUnits = factory();
}(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var VERSION = '1.0.0';

  // Normalised spelling: lower case, no spaces, u/µ/mc unified, all "per cubic millimetre" forms -> /ul, superscripts -> ^n.
  function norm(s) {
    // superscripts first: NFKC would turn "10⁹" into "109"
    var t = String(s == null ? '' : s).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, function (m) { return '^' + m.split('').map(function (c) { return '⁰¹²³⁴⁵⁶⁷⁸⁹'.indexOf(c); }).join(''); });
    t = t.toLowerCase().normalize('NFKC');
    t = t.replace(/\s+/g, '').replace(/[×✕]/g, 'x').replace(/µ|μ/g, 'u');
    t = t.replace(/\(([^)]*)\)/g, '$1');
    t = t.replace(/\*\*/g, '^').replace(/10\*(\d+)/g, '10^$1').replace(/10e(\d+)/g, '10^$1').replace(/10\^\^/g, '10^');
    t = t.replace(/(cumm|cmm|cu\.?mm|mm\^?3|mm³|cubicmm|mcl|microl(it(re|er))?|ul)/g, 'ul');
    t = t.replace(/^\*?x?(?=10\^)/, '');
    t = t.replace(/litre|liter|ltr/g, 'l').replace(/lakhs?|lacs?/g, 'lakh').replace(/thou(sand)?s?|k\b/g, 'k');
    t = t.replace(/millions?|mill?\b|mil/g, 'million').replace(/cells?|\/?cells/g, '');
    t = t.replace(/^\//, '/');
    return t;
  }

  // factor: canonical = reported x factor.  Aliases are written in normalised form.
  var U = {
    hb: { canonical: 'g/dL', units: [
      { id: 'g/dL', label: 'g/dL', factor: 1, aliases: ['g/dl', 'gm/dl', 'gms/dl', 'grams/dl', 'g%', 'gm%', 'gms%', 'gr/dl'] },
      { id: 'g/L', label: 'g/L', factor: 0.1, si: true, aliases: ['g/l', 'gm/l', 'gms/l'] },
      { id: 'mmol/L', label: 'mmol/L', factor: 1.6114, aliases: ['mmol/l'] } ] },
    hct: { canonical: '%', units: [
      { id: '%', label: '%', factor: 1, aliases: ['%', 'percent', 'vol%', '%vol'] },
      { id: 'L/L', label: 'L/L', factor: 100, si: true, aliases: ['l/l', 'fraction', 'ratio', '1'] } ] },
    mcv: { canonical: 'fL', units: [
      { id: 'fL', label: 'fL', factor: 1, si: true, aliases: ['fl', 'femtolitre', 'femtoliter', 'um^3', 'um3', 'cu', 'cumicron', 'cumicrons', 'cubicmicrons', 'cubicmicron'] } ] },
    rbc: { canonical: '×10⁶/µL', units: [
      { id: 'x10^6/uL', label: '×10⁶/µL', factor: 1, aliases: ['10^6/ul', 'million/ul', 'm/ul', 'mil/ul', 'millions/ul', '10^6/mm^3'] },
      { id: 'x10^12/L', label: '×10¹²/L', factor: 1, si: true, aliases: ['10^12/l', 't/l', 'tera/l'] },
      { id: '/uL', label: '/µL (cumm)', factor: 1e-6, aliases: ['/ul', 'ul', 'per ul'] } ] },
    retic: { canonical: '%', units: [
      { id: '%', label: '%', factor: 1, si: true, aliases: ['%', 'percent', '%ofrbc', '%rbc', '/100rbc'] },
      { id: 'permille', label: '‰ (per 1000 RBC)', factor: 0.1, aliases: ['‰', 'permille', '/1000rbc', 'per1000rbc'] },
      { id: 'fraction', label: 'fraction', factor: 100, aliases: ['fraction', 'ratio', 'l/l', '1'] } ] },
    arc: { canonical: '×10⁹/L', units: [
      { id: 'x10^9/L', label: '×10⁹/L', factor: 1, si: true, aliases: ['10^9/l', 'g/l'] },
      { id: 'x10^3/uL', label: '×10³/µL', factor: 1, aliases: ['10^3/ul', 'k/ul', 'thousand/ul'] },
      { id: 'x10^6/uL', label: '×10⁶/µL', factor: 1000, aliases: ['10^6/ul', 'million/ul', 'm/ul'] },
      { id: 'x10^12/L', label: '×10¹²/L', factor: 1000, aliases: ['10^12/l'] },
      { id: '/uL', label: '/µL (cumm)', factor: 0.001, aliases: ['/ul', 'ul'] } ] },
    rethe: { canonical: 'pg', units: [
      { id: 'pg', label: 'pg', factor: 1, aliases: ['pg', 'picogram', 'picograms', 'pg/cell'] },
      { id: 'fmol', label: 'fmol', factor: 1 / 0.06206, si: true, aliases: ['fmol', 'fmol/cell'] } ] },
    irf: { canonical: '%', units: [
      { id: '%', label: '%', factor: 1, si: true, aliases: ['%', 'percent'] },
      { id: 'fraction', label: 'fraction', factor: 100, aliases: ['fraction', 'ratio', '1'] } ] },
    rdw: { canonical: '%', units: [
      { id: '%', label: '%', factor: 1, si: true, aliases: ['%', 'percent', 'cv%', '%cv'] } ] },
    wbc: { canonical: '×10⁹/L', units: [
      { id: 'x10^9/L', label: '×10⁹/L', factor: 1, si: true, aliases: ['10^9/l', 'g/l'] },
      { id: 'x10^3/uL', label: '×10³/µL', factor: 1, aliases: ['10^3/ul', 'k/ul', 'thousand/ul', 'k/mm^3', '10^3/mm^3'] },
      { id: '/uL', label: '/µL (cumm)', factor: 0.001, aliases: ['/ul', 'ul', 'perul'] } ] },
    plt: { canonical: '×10⁹/L', units: [
      { id: 'x10^9/L', label: '×10⁹/L', factor: 1, si: true, aliases: ['10^9/l', 'g/l'] },
      { id: 'x10^3/uL', label: '×10³/µL', factor: 1, aliases: ['10^3/ul', 'k/ul', 'thousand/ul', '10^3/mm^3'] },
      { id: 'lakh/uL', label: 'lakhs/cumm', factor: 100, aliases: ['lakh/ul', 'lakh', 'x10^5/ul', '10^5/ul'] },
      { id: 'x10^4/uL', label: '×10⁴/µL', factor: 10, aliases: ['10^4/ul', 'x10^4/ul'] },
      { id: '/uL', label: '/µL (cumm)', factor: 0.001, aliases: ['/ul', 'ul'] } ] },
    mch: { canonical: 'pg', checkOnly: true, units: [
      { id: 'pg', label: 'pg', factor: 1, aliases: ['pg', 'picogram', 'picograms'] },
      { id: 'fmol', label: 'fmol', factor: 1 / 0.06206, si: true, aliases: ['fmol'] } ] },
    mchc: { canonical: 'g/dL', checkOnly: true, units: [
      { id: 'g/dL', label: 'g/dL', factor: 1, aliases: ['g/dl', 'gm/dl', 'g%', 'gm%', '%'] },
      { id: 'g/L', label: 'g/L', factor: 0.1, si: true, aliases: ['g/l'] },
      { id: 'mmol/L', label: 'mmol/L', factor: 1.6114, aliases: ['mmol/l'] } ] }
  };
  // Values outside these (canonical) are implausible for a unit guess. Wider than the engine's entry bounds on purpose.
  var TYPICAL = { hb: [2, 25], hct: [5, 75], mcv: [40, 160], rbc: [0.5, 10], retic: [0.05, 45], arc: [1, 1500], rethe: [10, 50],
    irf: [0, 80], rdw: [9, 40], wbc: [0.2, 400], plt: [3, 2500], mch: [10, 50], mchc: [20, 45] };

  Object.keys(U).forEach(function (p) { U[p].units.forEach(function (u) { u.keys = [norm(u.id)].concat(u.aliases.map(norm)); }); });

  function list(p) { return U[p] ? U[p].units : []; }
  function get(p, id) { return list(p).filter(function (u) { return u.id === id; })[0] || null; }
  function canonicalId(p) { return U[p] ? U[p].units[0].id : null; }
  function find(p, text) {
    if (!U[p] || text == null || String(text).trim() === '') return null;
    var k = norm(text);
    if (!k) return null;
    var best = null;
    list(p).forEach(function (u) { if (!best && u.keys.indexOf(k) >= 0) best = u; });
    if (!best && /^x?10\^/.test(k) === false && k.indexOf('10^') > 0) k = k.slice(k.indexOf('10^'));
    if (!best) list(p).forEach(function (u) { if (!best && u.keys.indexOf(k) >= 0) best = u; });
    return best;
  }
  function toCanonical(p, v, id) { var u = get(p, id); return v === null || v === undefined || !u ? null : v * u.factor; }
  function fromCanonical(p, v, id) { var u = get(p, id); return v === null || v === undefined || !u ? null : v / u.factor; }
  function plausible(p, canon) { var t = TYPICAL[p]; return !!t && canon >= t[0] && canon <= t[1]; }
  function infer(p, v) {
    if (!U[p] || typeof v !== 'number' || !isFinite(v)) return [];
    var c = [];
    list(p).forEach(function (u, i) { var x = v * u.factor; if (plausible(p, x)) c.push({ unit: u, canonical: x, order: i }); });
    // prefer the canonical/conventional unit, then SI, then others (list order)
    c.sort(function (a, b) { return a.order - b.order; });
    // collapse units with the same factor (e.g. x10^6/uL and x10^12/L): one is enough
    var seen = {}; return c.filter(function (x) { if (seen[x.unit.factor]) return false; seen[x.unit.factor] = 1; return true; });
  }
  function defaults(set) {
    var out = {};
    Object.keys(U).forEach(function (p) { var si = list(p).filter(function (u) { return u.si; })[0]; out[p] = set === 'si' && si ? si.id : list(p)[0].id; });
    return out;
  }
  // '8.8' '8,8' '150,000' '1,50,000' '4.1e6' -> number; returns null if not a number
  function parseNumber(s) {
    var t = String(s == null ? '' : s).trim().replace(/\s/g, '');
    if (t === '') return null;
    if (/^\d{1,3}(,\d{2})+,\d{3}(\.\d+)?$/.test(t) || /^\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) t = t.replace(/,/g, '');
    else if (/^\d+,\d{1,2}$/.test(t) || /^\d+,\d{4,}$/.test(t)) t = t.replace(',', '.');
    if (!/^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(t)) return null;
    var n = Number(t); return isFinite(n) ? n : null;
  }
  // Every alias (raw forms) that can appear in report text, for building search patterns. Longest first.
  var RAW_PATTERNS = {
    common: ['x\\s*10\\s*[\\^*]?\\s*\\d{1,2}\\s*/\\s*(?:[uµμ]l|l|cumm|cmm|cu\\.?\\s*mm|mm3|mm³)', '10\\s*[\\^*]\\s*\\d{1,2}\\s*/\\s*(?:[uµμ]l|l|cumm|cmm|mm3)',
      '[×x]\\s*10[⁰¹²³⁴⁵⁶⁷⁸⁹]+\\s*/\\s*(?:[uµμ]l|l|cumm|mm3)', '10[⁰¹²³⁴⁵⁶⁷⁸⁹]+\\s*/\\s*(?:[uµμ]l|l|cumm|mm3)', '10e\\d{1,2}\\s*/\\s*(?:[uµμ]l|l)',
      'lakhs?\\s*/\\s*(?:cumm|cmm|[uµμ]l|cu\\.?\\s*mm|mm3)', 'lacs?\\s*/\\s*(?:cumm|cmm|[uµμ]l|mm3)', 'lakhs?', 'millions?\\s*/\\s*(?:cumm|cmm|[uµμ]l|mm3)',
      'mill?\\s*/\\s*(?:cumm|cmm|[uµμ]l|mm3)', 'thou\\s*/\\s*(?:cumm|cmm|[uµμ]l|mm3)', '(?:cells\\s*)?/\\s*(?:cumm|cmm|[uµμ]l|cu\\.?\\s*mm|mm3|mm³)',
      'k\\s*/\\s*[uµμ]l', 'm\\s*/\\s*[uµμ]l', 't\\s*/\\s*l', 'g\\s*/\\s*l',
      'gms?\\s*/\\s*dl', 'g\\s*/\\s*dl', 'gms?\\s*%', 'g\\s*%', 'mmol\\s*/\\s*l', 'l\\s*/\\s*l', 'f\\s*l\\b', 'fl\\b', 'cu\\.?\\s*microns?', '[uµμ]m3', 'pg\\b', 'fmol\\b', '‰', '%'] };

  return { VERSION: VERSION, PARAMS: Object.keys(U), list: list, get: get, find: find, norm: norm, canonicalId: canonicalId,
    canonicalLabel: function (p) { return U[p] ? U[p].units[0].label : ''; }, isCheckOnly: function (p) { return !!(U[p] && U[p].checkOnly); },
    toCanonical: toCanonical, fromCanonical: fromCanonical, infer: infer, plausible: plausible, defaults: defaults, parseNumber: parseNumber,
    TYPICAL: TYPICAL, RAW_UNIT_PATTERN: RAW_PATTERNS.common };
}));
