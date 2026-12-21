/*
 * Reticulocyte & Anemia Workup — lab report reader
 * Copyright 2026 DAS Holding. Licensed under the Apache License, Version 2.0.
 *
 * Reads the values, units and reference ranges this tool uses from a lab report, so the clinician does not type them.
 * Pure functions, no network: it receives TEXT (typed, pasted, from a PDF's text layer or from OCR in the page),
 * or structured CSV, HL7 v2 (ORU OBX segments) or FHIR JSON (Observation / Bundle).
 *
 *   RetReport.parse(text, { kind?: 'auto'|'text'|'csv'|'hl7'|'fhir', method?: 'paste'|'text'|'pdf'|'image'|... })
 *     -> { items: { hb: {...}, ... }, alternates, patient: { sex, ageMonths, group, groupNote }, checks, missing }
 *
 * Each item keeps the report's own unit and range ("as reported") and the converted value and range in the
 * tool's units ("canonical"). Nothing here decides anything clinical; the clinician reviews every item.
 * Patient names, IDs and dates are never extracted; only sex and age are read, to suggest the patient group.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../engine/units.js'));
  else root.RetReport = factory(root.RetUnits);
}(typeof self !== 'undefined' ? self : this, function (RetUnits) {
  'use strict';
  var VERSION = '1.0.0';
  var ENGINE_PARAMS = ['hb', 'hct', 'mcv', 'retic', 'rbc', 'arc', 'rethe', 'irf', 'rdw', 'wbc', 'plt'];
  var CORE = ['hb', 'hct', 'mcv', 'retic'];
  var H = 'h(?:a|ae|e)?moglobin';

  // Name patterns, most specific first. `not` rejects a match by the text right after it; `notBefore` by the text right before.
  var NAMES = [
    { p: 'rethe', re: new RegExp('\\b(?:ret[\\s.-]*he\\b|ret[\\s.-]*hgb|reticulocyte\\s+' + H + '(?:\\s+(?:equivalent|content))?|retic(?:ulocyte)?\\s+hb(?:\\s+(?:equivalent|content))?|chr\\b)', 'gi') },
    { p: 'irf', re: /\b(?:irf\b|immature\s+retic(?:ulocyte)?s?\s+fraction)/gi },
    { p: 'arc', re: /\b(?:absolute\s+retic(?:ulocyte)?s?(?:\s+count)?|retic(?:ulocyte)?s?\s+(?:count\s*)?(?:absolute|abs\b|#)|ret(?:ic)?\s*#|ret[\s.-]*abs\b|abs(?:olute)?\.?\s+retic\w*|arc\b)/gi },
    { p: 'mchc', re: new RegExp('\\b(?:mchc\\b|mean\\s+(?:corpuscular|cell)\\s+' + H + '\\s+conc(?:entration)?)', 'gi') },
    { p: 'mch', re: new RegExp('\\b(?:mch\\b|mean\\s+(?:corpuscular|cell)\\s+' + H + '(?!\\s+conc))', 'gi') },
    { p: 'mcv', re: /\b(?:mcv\b|mean\s+(?:corpuscular|cell)\s+volume)/gi },
    { p: 'rdw', re: /\b(?:rdw(?:\s*[-‐–]?\s*cv\b)?|red\s+(?:blood\s+)?cell\s+distribution\s+width(?:\s*[-(]?\s*cv\)?)?)/gi, not: /^\s*[-‐–(]?\s*sd\b/i },
    { p: 'retic', re: /\b(?:retic(?:ulocyte)?s?(?:\s+count)?|ret\s*%|ret\b)/gi,
      not: new RegExp('^\\s*(?:count\\s+)?(?:production|index|corrected|' + H + '|hb\\b|he\\b|hgb|absolute|abs\\b|#|fraction|maturation|-?\\s*he\\b|mean)', 'i'),
      notBefore: /(?:immature|absolute|corrected|abs\.?)\s*$/i },
    { p: 'hct', re: new RegExp('\\b(?:' + 'h(?:a|ae|e)?matocrit|hct\\b|pcv\\b|packed\\s+cell\\s+volume)', 'gi') },
    { p: 'hb', re: new RegExp('\\b(?:' + H + '|hgb\\b|hb\\b)', 'gi'),
      not: /^\s*(?:a1c|a2|a\b|f\b|e\b|s\b|h\b|c\b|electrophoresis|hplc|variant|typing|mass|conc|equivalent|content)/i,
      notBefore: /(?:corpuscular|cell|reticulocyte|retic|ret|mean)\s*$/i },
    { p: 'rbc', re: /\b(?:total\s+rbc(?:\s+count)?|r\.?\s?b\.?\s?c\.?(?:\s+count)?(?=[\s:(-]|$)|red\s+(?:blood\s+)?cells?(?:\s+count)?|erythrocytes?(?:\s+count)?)/gi,
      not: /^\s*(?:-?\s*he\b|morphology|distribution|indices|series|smear|mass)/i, notBefore: /(?:n|nucleated|distribution\s+width\s+of)\s*$/i },
    { p: 'wbc', re: /\b(?:total\s+(?:leu[ck]ocyte|wbc|white\s+(?:blood\s+)?cell)s?(?:\s+count)?|tlc\b|wbc(?:\s+count)?|w\.b\.c\.?|white\s+(?:blood\s+)?cells?(?:\s+count)?|leu[ck]ocytes?(?:\s+count)?|total\s+count\b)/gi,
      not: /^\s*(?:differential|morphology|dlc)/i },
    { p: 'plt', re: /\b(?:platelets?(?:\s+count)?|plt\b|thrombocytes?(?:\s+count)?)/gi,
      not: /^\s*(?:distribution|crit|large|morphology|clump|mean|volume)/i, notBefore: /(?:mean)\s*$/i }
  ];
  var LOINC = { '718-7': 'hb', '20509-6': 'hb', '4544-3': 'hct', '20570-8': 'hct', '787-2': 'mcv', '789-8': 'rbc', '785-6': 'mch', '786-4': 'mchc',
    '788-0': 'rdw', '6690-2': 'wbc', '26464-8': 'wbc', '777-3': 'plt', '26515-7': 'plt',
    '4679-7': 'retic', '17849-1': 'retic', '31112-6': 'retic', '14196-0': 'arc', '60474-4': 'arc', '42758-3': 'arc', '40665-2': 'arc' };

  var NUM = '(?:\\d{1,3}(?:,\\d{2})+,\\d{3}|\\d{1,3}(?:,\\d{3})+|\\d+(?:[.,]\\d+)?|\\.\\d+)';
  var UNIT_RE = new RegExp('(?:' + RetUnits.RAW_UNIT_PATTERN.join('|') + ')', 'gi');

  function blank(s, a, b) { return s.slice(0, a) + ' '.repeat(b - a) + s.slice(b); }

  // OCR often reads 0 as O and 1 as l/I inside numbers.
  function ocrFix(line) {
    return line.replace(/(\d)[Oo](?=[\d.,]|\b)/g, '$10').replace(/(^|[\s(])[Oo](?=[.,]\d)/g, '$10')
      .replace(/(\d)[lI|](?=\d)/g, '$11').replace(/(\d)\s*[.,]\s+(\d)/g, '$1.$2');
  }

  // Find all parameter names in a line; drop overlaps (earlier entries in NAMES win, then longer).
  function findNames(line) {
    var hits = [];
    NAMES.forEach(function (n, pri) {
      n.re.lastIndex = 0; var m;
      while ((m = n.re.exec(line))) {
        var after = line.slice(m.index + m[0].length, m.index + m[0].length + 30), before = line.slice(Math.max(0, m.index - 30), m.index);
        if (n.not && n.not.test(after)) continue;
        if (n.notBefore && n.notBefore.test(before)) continue;
        hits.push({ p: n.p, start: m.index, end: m.index + m[0].length, pri: pri });
      }
    });
    hits.sort(function (a, b) { return a.start - b.start || a.pri - b.pri || (b.end - b.start) - (a.end - a.start); });
    var out = [];
    hits.forEach(function (h) { if (!out.some(function (o) { return h.start < o.end && o.start < h.end; })) out.push(h); });
    return out.sort(function (a, b) { return a.start - b.start; });
  }

  function readSegment(p, nameText, seg) {
    // 1. unit: search the name (e.g. "Hemoglobin (g/dL)") and the segment
    var unit = null, unitText = '', work = seg;
    [nameText, seg].some(function (region, ri) {
      UNIT_RE.lastIndex = 0; var m;
      while ((m = UNIT_RE.exec(region))) {
        var u = RetUnits.find(p, m[0]);
        if (u) { unit = u; unitText = m[0].trim(); if (ri === 1) work = blank(work, m.index, m.index + m[0].length); return true; }
      }
      return false;
    });
    // blank other unit-like text (it may hold digits such as 10^9)
    UNIT_RE.lastIndex = 0; var um;
    while ((um = UNIT_RE.exec(work))) work = blank(work, um.index, um.index + um[0].length);
    work = work.replace(/\([A-Za-z][A-Za-z\s-]{0,14}\)/g, function (m) { return ' '.repeat(m.length); });
    // 2. range
    var lo = null, hi = null, rangeText = '', r, loRaw = null, hiRaw = null;
    var rr = new RegExp('(' + NUM + ')\\s*(?:-|–|—|to|‐)\\s*(' + NUM + ')', 'i');
    var vi = new RegExp('(?:^|[^\\d.,])(' + NUM + ')(?![\\d])');
    var firstNum = work.match(vi);
    if ((r = work.match(rr))) {
      var rStart = work.indexOf(r[0]);
      // the value is the first number before the range, or (rarely) after it
      lo = RetUnits.parseNumber(r[1]); hi = RetUnits.parseNumber(r[2]); rangeText = r[0]; loRaw = r[1]; hiRaw = r[2];
      work = blank(work, rStart, rStart + r[0].length);
      firstNum = work.match(vi);
    } else if ((r = work.match(new RegExp('(?:<|≤|<=|up\\s*to|less\\s+than|below)\\s*(' + NUM + ')', 'i')))) {
      hi = RetUnits.parseNumber(r[1]); hiRaw = r[1]; rangeText = r[0]; work = blank(work, work.indexOf(r[0]), work.indexOf(r[0]) + r[0].length); firstNum = work.match(vi);
    } else if ((r = work.match(new RegExp('(?:>|≥|>=|more\\s+than|above)\\s*(' + NUM + ')', 'i')))) {
      lo = RetUnits.parseNumber(r[1]); loRaw = r[1]; rangeText = r[0]; work = blank(work, work.indexOf(r[0]), work.indexOf(r[0]) + r[0].length); firstNum = work.match(vi);
    }
    if (!firstNum) return null;
    var value = RetUnits.parseNumber(firstNum[1]);
    if (value === null) return null;
    var flag = (seg.match(/(?:^|\s)(HH|LL|H|L|High|Low|Critical|↑|↓|\*)(?=\s|$)/i) || [])[1] || null;
    return { value: value, unit: unit, unitText: unitText, lo: lo, hi: hi, rangeText: rangeText, flag: flag, valueRaw: firstNum[1], loRaw: loRaw, hiRaw: hiRaw };
  }

  // Typical reference-interval limits (tool units). Used only to repair decimal points that OCR missed.
  var REF_BANDS = { hb: [[7, 15], [11, 20]], hct: [[20, 45], [33, 62]], mcv: [[55, 92], [80, 115]], rbc: [[2.5, 5.2], [3.8, 7.2]], retic: [[0.1, 1.6], [0.9, 6]],
    arc: [[8, 70], [40, 200]], rethe: [[18, 33], [28, 45]], irf: [[0, 12], [4, 30]], rdw: [[9, 14], [12.5, 19]], wbc: [[2.5, 7.5], [8, 22]], plt: [[80, 250], [250, 600]],
    mch: [[18, 31], [26, 37]], mchc: [[27, 35], [32, 39]] };
  function decimalVariants(rawTok) {
    var t = String(rawTok || '').replace(/,/g, '');
    if (/^\d$/.test(t)) return [Number('0.' + t)];          // "0.5" read as "5"
    if (!/^\d{2,4}$/.test(t)) return [];
    var out = [];
    for (var k = 1; k <= Math.min(2, t.length - 1); k++) out.push(Number(t.slice(0, t.length - k) + '.' + t.slice(t.length - k)));
    return out;
  }
  function inBand(p, i, canon) { var b = REF_BANDS[p] && REF_BANDS[p][i]; return !b || canon === null || (canon >= b[0] && canon <= b[1]); }
  // OCR text only: if a number without a decimal point is far outside what the range (or the parameter) allows, try the
  // decimal point OCR most likely missed. Every change is reported and the item is marked low confidence.
  function repairDecimals(p, raw, f, notes) {
    var changed = false;
    ['lo', 'hi'].forEach(function (b, i) {
      if (raw[b] === null || inBand(p, i, raw[b] * f)) return;
      var alt = decimalVariants(raw[b + 'Raw']).filter(function (x) { return inBand(p, i, x * f); });
      if (alt.length) { notes.push('Range ' + (i ? 'upper' : 'lower') + ' limit read as ' + raw[b] + ' — no decimal point visible; taken as ' + alt[0] + '.'); raw[b] = alt[0]; changed = true; }
    });
    var lo = raw.lo !== null ? raw.lo * f : (REF_BANDS[p] ? REF_BANDS[p][0][0] : null), hi = raw.hi !== null ? raw.hi * f : (REF_BANDS[p] ? REF_BANDS[p][1][1] : null);
    var fits = function (c) { return RetUnits.plausible(p, c) && (lo === null || c >= lo / 3) && (hi === null || c <= hi * 3); };
    if (!fits(raw.value * f)) {
      var mid = lo !== null && hi !== null ? Math.sqrt(Math.max(lo, 1e-3) * Math.max(hi, 1e-3)) : null;
      var alt = decimalVariants(raw.valueRaw).filter(function (x) { return fits(x * f); });
      if (mid !== null) alt.sort(function (a, b) { return Math.abs(Math.log(a * f / mid)) - Math.abs(Math.log(b * f / mid)); });
      if (alt.length) { notes.push('Read as ' + raw.value + ' — no decimal point visible; taken as ' + alt[0] + '. Check against the report.'); raw.value = alt[0]; changed = true; }
    }
    return changed;
  }

  function finishItem(p, raw, ctx) {
    var notes = [], unit = raw.unit, unitSource = unit ? 'report' : 'none', conf = 'high';
    if (ctx.ocr) {
      // OCR: repair a missing decimal point first, in the report's unit (or the tool's unit when none is shown)
      var u0 = unit || RetUnits.get(p, RetUnits.canonicalId(p));
      if (u0 && repairDecimals(p, raw, u0.factor, notes)) { conf = 'low'; if (!unit) { unit = u0; unitSource = 'inferred'; notes.push('No unit read; taken as ' + u0.label + '.'); } }
    }
    if (unit && !RetUnits.plausible(p, raw.value * unit.factor)) {
      var alt = RetUnits.infer(p, raw.value);
      if (alt.length) { notes.push('The value does not fit the unit "' + raw.unitText + '"; read as ' + alt[0].unit.label + '.'); unit = alt[0].unit; unitSource = 'inferred'; conf = 'low'; }
      else { notes.push('The value is implausible in ' + unit.label + '.'); conf = 'low'; }
    }
    if (!unit) {
      var c = RetUnits.infer(p, raw.value);
      if (c.length) {
        unit = c[0].unit; unitSource = 'inferred'; conf = c.length > 1 ? 'low' : 'medium';
        notes.push('No unit on the report; read as ' + unit.label + (c.length > 1 ? ' (could also be ' + c.slice(1).map(function (x) { return x.unit.label; }).join(' or ') + ')' : '') + '.');
      } else { notes.push('No unit, and the value is implausible for any known unit.'); conf = 'low'; }
    }
    if (ctx.ocr && conf === 'high') conf = 'medium';
    var f = unit ? unit.factor : null;
    var canon = { value: f === null ? null : raw.value * f, lo: f === null || raw.lo === null ? null : raw.lo * f, hi: f === null || raw.hi === null ? null : raw.hi * f };
    if (canon.value !== null && canon.lo !== null && canon.hi !== null && canon.lo > canon.hi) { notes.push('Range low is above high; range ignored.'); canon.lo = canon.hi = null; conf = 'low'; }
    // range on a different scale from the value (e.g. value in g/L, range in g/dL)
    var wide = ['retic', 'arc', 'irf', 'wbc', 'plt'].indexOf(p) >= 0;
    if (!wide && canon.value !== null && ((canon.hi && canon.value > canon.hi * 5) || (canon.lo && canon.value < canon.lo / 5))) {
      notes.push('The value and its reference range look like different units; check both.'); conf = 'low';
    }
    if (!raw.rangeText) notes.push('No reference range on the report for this value.');
    return { param: p, value: raw.value, unit: unit ? unit.id : null, unitLabel: unit ? unit.label : '', unitText: raw.unitText || '', unitSource: unitSource,
      lo: raw.lo, hi: raw.hi, rangeText: raw.rangeText || '', canonical: canon, flag: raw.flag, line: (ctx.line || '').trim().slice(0, 240), lineNo: ctx.lineNo,
      confidence: conf, notes: notes, via: ctx.via };
  }

  // ---------------------------------------------------------------- formats
  function parseTextLines(lines, method) {
    var found = [];
    lines.forEach(function (rawLine, i) {
      var line = String(rawLine).replace(/\t/g, '   ').replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\u00a0/g, ' ');
      if (method === 'image' || method === 'pdf-ocr') line = ocrFix(line);
      if (line.trim().length < 3 || line.length > 600) return;
      var names = findNames(line);
      names.forEach(function (n, k) {
        var segEnd = k + 1 < names.length ? names[k + 1].start : line.length;
        var raw = readSegment(n.p, line.slice(n.start, n.end), line.slice(n.end, segEnd));
        if (raw) found.push(finishItem(n.p, raw, { line: line, lineNo: i + 1, via: 'text', ocr: method === 'image' || method === 'pdf-ocr' }));
      });
    });
    return found;
  }

  function parseCsv(text) {
    var rows = text.split(/\r?\n/).filter(function (l) { return l.trim(); }).map(splitCsv);
    if (!rows.length) return [];
    var h = rows[0].map(function (x) { return x.toLowerCase().trim(); });
    var col = function (re) { for (var i = 0; i < h.length; i++) if (re.test(h[i])) return i; return -1; };
    var cName = col(/^(test|parameter|analyte|name|investigation|component|item|description)/), cVal = col(/^(value|result|observed|observation)/),
      cUnit = col(/^units?/), cRange = col(/(range|reference|ref|normal|interval|biological)/), cLo = col(/^(low|lower|min|ref.?low)/), cHi = col(/^(high|upper|max|ref.?high)/),
      cCode = col(/(loinc|code)/);
    if (cName < 0 || cVal < 0) return parseTextLines(rows.map(function (r) { return r.join('   '); }), 'text');
    var out = [];
    rows.slice(1).forEach(function (r, i) {
      var name = r[cName] || '', p = cCode >= 0 && LOINC[String(r[cCode]).trim()] ? LOINC[String(r[cCode]).trim()] : (findNames(name)[0] || {}).p;
      if (!p) return;
      var value = RetUnits.parseNumber(String(r[cVal]).replace(/[^\d.,]/g, ''));
      if (value === null) return;
      var unitText = cUnit >= 0 ? r[cUnit] : '', unit = RetUnits.find(p, unitText);
      var lo = cLo >= 0 ? RetUnits.parseNumber(r[cLo]) : null, hi = cHi >= 0 ? RetUnits.parseNumber(r[cHi]) : null, rangeText = '';
      if (cRange >= 0 && r[cRange]) {
        rangeText = r[cRange];
        var m = String(r[cRange]).match(new RegExp('(' + NUM + ')\\s*(?:-|–|to)\\s*(' + NUM + ')'));
        if (m) { lo = RetUnits.parseNumber(m[1]); hi = RetUnits.parseNumber(m[2]); }
        else if ((m = String(r[cRange]).match(new RegExp('<\\s*(' + NUM + ')')))) hi = RetUnits.parseNumber(m[1]);
        else if ((m = String(r[cRange]).match(new RegExp('>\\s*(' + NUM + ')')))) lo = RetUnits.parseNumber(m[1]);
      } else if (lo !== null || hi !== null) rangeText = (lo === null ? '' : lo) + '-' + (hi === null ? '' : hi);
      out.push(finishItem(p, { value: value, unit: unit, unitText: unitText, lo: lo, hi: hi, rangeText: rangeText, flag: null }, { line: r.join(', '), lineNo: i + 2, via: 'csv' }));
    });
    return out;
  }
  function splitCsv(line) {
    var out = [], cur = '', q = false, sep = line.indexOf('\t') >= 0 && line.indexOf(',') < 0 ? '\t' : (line.split(';').length > line.split(',').length ? ';' : ',');
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === '"') { if (q && line[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
      else if (ch === sep && !q) { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur); return out.map(function (s) { return s.trim(); });
  }

  function parseHl7(text) {
    var segs = text.split(/\r\n|\r|\n/).filter(Boolean), out = [], patient = {};
    segs.forEach(function (s, i) {
      var f = s.split('|');
      if (f[0] === 'PID') { patient.sex = (f[8] || '').toUpperCase(); patient.dob = (f[7] || '').slice(0, 8); }
      if (f[0] === 'MSH') patient.ref = (f[6] || '').slice(0, 8);
      if (f[0] === 'OBR' && f[7]) patient.ref = f[7].slice(0, 8);
      if (f[0] !== 'OBX') return;
      var id = (f[3] || '').split('^'), code = id[0], text3 = id[1] || id[0], sys = id[2] || '';
      var p = (sys === 'LN' || /^\d+-\d$/.test(code)) && LOINC[code] ? LOINC[code] : (findNames(text3)[0] || {}).p;
      if (!p) return;
      var value = RetUnits.parseNumber(f[5]);
      if (value === null) return;
      var unitText = (f[6] || '').split('^')[0], unit = RetUnits.find(p, unitText);
      var lo = null, hi = null, rangeText = f[7] || '', m;
      if ((m = rangeText.match(new RegExp('(' + NUM + ')\\s*-\\s*(' + NUM + ')')))) { lo = RetUnits.parseNumber(m[1]); hi = RetUnits.parseNumber(m[2]); }
      else if ((m = rangeText.match(new RegExp('<\\s*(' + NUM + ')')))) hi = RetUnits.parseNumber(m[1]);
      else if ((m = rangeText.match(new RegExp('>\\s*(' + NUM + ')')))) lo = RetUnits.parseNumber(m[1]);
      out.push(finishItem(p, { value: value, unit: unit, unitText: unitText, lo: lo, hi: hi, rangeText: rangeText, flag: f[8] || null },
        { line: 'OBX ' + code + ' ' + text3 + ' ' + f[5] + ' ' + unitText + ' ' + rangeText, lineNo: i + 1, via: 'hl7' }));
    });
    var pt = {};
    if (/^[MF]$/.test(patient.sex)) pt.sex = patient.sex === 'F' ? 'female' : 'male';
    if (/^\d{8}$/.test(patient.dob || '')) pt.ageMonths = monthsBetween(patient.dob, /^\d{8}$/.test(patient.ref || '') ? patient.ref : null);
    return { items: out, patient: pt };
  }
  function monthsBetween(dob, ref) {
    var d = new Date(+dob.slice(0, 4), +dob.slice(4, 6) - 1, +dob.slice(6, 8)), r = ref ? new Date(+ref.slice(0, 4), +ref.slice(4, 6) - 1, +ref.slice(6, 8)) : new Date();
    var m = (r.getFullYear() - d.getFullYear()) * 12 + (r.getMonth() - d.getMonth()) - (r.getDate() < d.getDate() ? 1 : 0);
    return m >= 0 && m < 1600 ? m : null;
  }

  function parseFhir(json) {
    var res = [], out = [], pt = {};
    var push = function (r) { if (r && typeof r === 'object') res.push(r); };
    if (Array.isArray(json)) json.forEach(push);
    else if (json.resourceType === 'Bundle') (json.entry || []).forEach(function (e) { push(e.resource); });
    else push(json);
    var refDate = null;
    res.forEach(function (r) {
      if (r.resourceType === 'Patient') { if (r.gender === 'female' || r.gender === 'male') pt.sex = r.gender; if (r.birthDate) pt.birth = r.birthDate; }
      if (r.resourceType === 'DiagnosticReport' && (r.effectiveDateTime || r.issued)) refDate = (r.effectiveDateTime || r.issued);
      if (r.resourceType === 'Observation') {
        if (r.component) r.component.forEach(function (c) { res.push(Object.assign({ resourceType: 'Observation', effectiveDateTime: r.effectiveDateTime }, c)); });
        if (!refDate && r.effectiveDateTime) refDate = r.effectiveDateTime;
      }
    });
    res.forEach(function (r, i) {
      if (r.resourceType !== 'Observation' || !r.valueQuantity) return;
      var codes = ((r.code || {}).coding || []), p = null, label = (r.code || {}).text || '';
      codes.forEach(function (c) { if (!p && /loinc/.test(c.system || '') && LOINC[c.code]) p = LOINC[c.code]; if (!label && c.display) label = c.display; });
      if (!p) { var nm = findNames(label)[0] || findNames(codes.map(function (c) { return c.display || ''; }).join(' '))[0]; p = nm && nm.p; }
      if (!p) return;
      var q = r.valueQuantity, value = typeof q.value === 'number' ? q.value : RetUnits.parseNumber(q.value);
      if (value === null) return;
      var unitText = q.unit || q.code || '', unit = RetUnits.find(p, q.code) || RetUnits.find(p, q.unit);
      var rr = (r.referenceRange || [])[0] || {}, lo = rr.low && typeof rr.low.value === 'number' ? rr.low.value : null, hi = rr.high && typeof rr.high.value === 'number' ? rr.high.value : null;
      if (lo === null && hi === null && rr.text) { var m = rr.text.match(new RegExp('(' + NUM + ')\\s*-\\s*(' + NUM + ')')); if (m) { lo = RetUnits.parseNumber(m[1]); hi = RetUnits.parseNumber(m[2]); } }
      var interp = (((r.interpretation || [])[0] || {}).coding || [{}])[0].code || null;
      out.push(finishItem(p, { value: value, unit: unit, unitText: unitText, lo: lo, hi: hi, rangeText: lo !== null || hi !== null ? (lo === null ? '' : lo) + '-' + (hi === null ? '' : hi) : (rr.text || ''), flag: interp },
        { line: 'Observation ' + (codes[0] ? codes[0].code + ' ' : '') + label + ' ' + value + ' ' + unitText, lineNo: i + 1, via: 'fhir' }));
    });
    if (pt.birth) { var b = pt.birth.replace(/-/g, '').slice(0, 8), rd = refDate ? refDate.replace(/-/g, '').slice(0, 8) : null; if (/^\d{8}$/.test(b)) pt.ageMonths = monthsBetween(b, rd && /^\d{8}$/.test(rd) ? rd : null); delete pt.birth; }
    return { items: out, patient: pt };
  }

  // ---------------------------------------------------------------- patient group (sex and age only)
  function readPatient(text) {
    var pt = {}, t = text.slice(0, 4000), m;
    if ((m = t.match(/\b(?:sex|gender)\s*[:\-]?\s*(female|male|f|m)\b/i)) || (m = t.match(/\b\d{1,3}\s*(?:y|yr|yrs|years?)\.?\s*[\/,|]\s*(female|male|f|m)\b/i)) ||
        (m = t.match(/\bage\s*\/\s*(?:sex|gender)\s*[:\-]?\s*\d{1,3}\s*(?:y|yr|yrs|years?|m|mo|months?|d|days?)?\.?\s*[\/,|]\s*(female|male|f|m)\b/i))) pt.sex = /^f/i.test(m[1]) ? 'female' : 'male';
    else if (/\b(?:mrs|ms|miss)\.?\s/i.test(t)) pt.sexHint = 'female';
    else if (/\bmr\.?\s/i.test(t)) pt.sexHint = 'male';
    var ageRe = /\bage(?:\s*\/\s*(?:sex|gender))?\s*[:\-]?\s*(\d{1,3})\s*(y|yr|yrs|years?|m|mo|mon|months?|d|days?)?\.?(?:\s*(\d{1,2})\s*(m|mo|months?))?/i;
    if ((m = t.match(ageRe)) || (m = t.match(/\b(\d{1,3})\s*(y|yr|yrs|years?)\.?\s*[\/,|]\s*(?:f|m|female|male)\b/i))) {
      var n = +m[1], u = (m[2] || 'y').toLowerCase();
      pt.ageMonths = /^d/.test(u) ? Math.floor(n / 30) : /^m/.test(u) ? n : n * 12 + (m[3] ? +m[3] : 0);
    }
    if (/\b(pregnan\w*|antenatal|ANC\b|gestation\w*|trimester|\d{1,2}\s*weeks?\s+(?:of\s+)?(?:gestation|pregnancy|POG))/i.test(text)) pt.pregnancy = true;
    return pt;
  }
  function suggestGroup(pt) {
    var a = pt.ageMonths, sex = pt.sex || pt.sexHint, note = [];
    if (pt.sexHint && !pt.sex) note.push('Sex guessed from a title (Mr/Mrs/Ms); confirm.');
    var g = null;
    if (typeof a === 'number') {
      if (a < 6) g = 'infant'; else if (a < 24) g = 'peds623'; else if (a < 60) g = 'peds2459'; else if (a < 144) g = 'child'; else if (a < 180) g = 'adol';
      else if (sex) g = sex;
    } else if (sex) { g = sex; note.push('Age not found; adult assumed. Confirm.'); }
    if (!g) note.push('Age and sex not found: choose the patient group.');
    if (g === 'female' && pt.pregnancy) note.push('The report mentions pregnancy: choose the trimester.');
    else if (g === 'female') note.push('If the patient is pregnant, choose the trimester.');
    return { group: g, note: note.join(' ') };
  }

  // ---------------------------------------------------------------- consistency checks between values on the same report
  function checks(items) {
    var c = [], v = function (p) { return items[p] && items[p].canonical.value; };
    var hb = v('hb'), hct = v('hct'), mcv = v('mcv'), rbc = v('rbc'), mchc = v('mchc'), mch = v('mch'), retic = v('retic'), arc = v('arc');
    if (hb && hct && mchc && Math.abs(hb / hct * 100 - mchc) > 1.5) c.push({ level: 'warn', params: ['hb', 'hct'], text: 'Hb ÷ Hct gives MCHC ' + (hb / hct * 100).toFixed(1) + ' g/dL, but the report says ' + mchc.toFixed(1) + '. One of Hb, Hct or MCHC may have been misread.' });
    if (hct && rbc && mcv && Math.abs(rbc * mcv / 10 - hct) / hct > 0.06) c.push({ level: 'warn', params: ['hct', 'rbc', 'mcv'], text: 'RBC × MCV gives Hct ' + (rbc * mcv / 10).toFixed(1) + '%, but the report says ' + hct.toFixed(1) + '%. Check RBC, MCV and Hct.' });
    if (hb && rbc && mch && Math.abs(hb * 10 / rbc - mch) > 1.5) c.push({ level: 'warn', params: ['hb', 'rbc'], text: 'Hb ÷ RBC gives MCH ' + (hb * 10 / rbc).toFixed(1) + ' pg, but the report says ' + mch.toFixed(1) + '. Check Hb and RBC.' });
    if (retic && rbc && arc && Math.abs(retic * rbc * 10 - arc) / arc > 0.15) c.push({ level: 'warn', params: ['retic', 'rbc'], text: 'Retic % × RBC gives ARC ' + (retic * rbc * 10).toFixed(1) + ' ×10⁹/L, but the report says ' + arc.toFixed(1) + '. Check retic % and RBC.' });
    if (hb && hct && mchc === null && (hb / hct * 100 < 26.5 || hb / hct * 100 > 37.5)) c.push({ level: 'warn', params: ['hb', 'hct'], text: 'Hb and Hct do not fit together (implied MCHC ' + (hb / hct * 100).toFixed(1) + ' g/dL). Check both, and their units.' });
    return c;
  }

  // ---------------------------------------------------------------- main
  function detect(text) {
    var t = text.trim();
    if (/^MSH\|/.test(t)) return 'hl7';
    if (/^[\[{]/.test(t)) { try { var j = JSON.parse(t); if (j && (j.resourceType || (Array.isArray(j) && j[0] && j[0].resourceType))) return 'fhir'; } catch (e) { /* not JSON */ } }
    var first = t.split(/\r?\n/)[0] || '';
    if ((first.split(',').length >= 3 || first.split('\t').length >= 3 || first.split(';').length >= 3) && /(test|parameter|analyte|name|investigation)/i.test(first) && /(value|result)/i.test(first)) return 'csv';
    return 'text';
  }

  function parse(text, opts) {
    opts = opts || {};
    var src = String(text == null ? '' : text);
    var kind = opts.kind && opts.kind !== 'auto' ? opts.kind : detect(src);
    var list = [], ptStruct = {};
    if (kind === 'hl7') { var h = parseHl7(src); list = h.items; ptStruct = h.patient; }
    else if (kind === 'fhir') { var f = parseFhir(JSON.parse(src)); list = f.items; ptStruct = f.patient; }
    else if (kind === 'csv') list = parseCsv(src);
    else list = parseTextLines(src.split(/\r\n|\r|\n/), opts.method);
    var items = {}, alternates = [];
    var rank = { high: 0, medium: 1, low: 2 };
    list.forEach(function (it) {
      var cur = items[it.param];
      if (!cur) items[it.param] = it;
      else if (rank[it.confidence] < rank[cur.confidence]) { alternates.push(cur); items[it.param] = it; }
      else alternates.push(it);
    });
    Object.keys(items).forEach(function (p) {
      var alts = alternates.filter(function (a) { return a.param === p && Math.abs((a.canonical.value || 0) - (items[p].canonical.value || 0)) > 1e-9; });
      if (alts.length) { items[p].notes.push('Also found ' + alts.map(function (a) { return a.value + (a.unitText ? ' ' + a.unitText : '') + ' (line ' + a.lineNo + ')'; }).join(', ') + '; the first clear match is used.'); if (items[p].confidence === 'high') items[p].confidence = 'medium'; }
    });
    var pt = Object.assign(kind === 'text' || kind === 'csv' ? readPatient(src) : {}, ptStruct);
    if ((kind === 'hl7' || kind === 'fhir') && /pregnan|trimester|gestation/i.test(src)) pt.pregnancy = true;
    var sg = suggestGroup(pt);
    return { version: VERSION, kind: kind, method: opts.method || kind, items: items, alternates: alternates,
      patient: { sex: pt.sex || pt.sexHint || null, ageMonths: typeof pt.ageMonths === 'number' ? pt.ageMonths : null, pregnancy: !!pt.pregnancy, group: sg.group, groupNote: sg.note },
      checks: checks(items), missing: CORE.filter(function (p) { return !items[p]; }),
      engineParams: ENGINE_PARAMS.filter(function (p) { return items[p]; }) };
  }

  return { VERSION: VERSION, parse: parse, detect: detect, findNames: findNames, CORE: CORE, ENGINE_PARAMS: ENGINE_PARAMS, LOINC: LOINC };
}));
