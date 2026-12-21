// Clinician feedback: receive (public, opt-in), summarise (public, aggregate only), export and delete (admin only).
// Feedback is de-identified case data plus the clinician's verdict. It belongs to DAS Holding under FEEDBACK_TERMS.md
// and is NOT published with the open-source code.
import Engine from '../../engine/retic-engine.js';
import TH from '../../engine/thresholds.json' with { type: 'json' };

const SCHEMA = 'retic-feedback/1';
const EXPORT_SCHEMA = 'retic-feedback-export/1';
const VALUE_KEYS = ['hb', 'hct', 'mcv', 'retic', 'rbc', 'rethe', 'irf', 'wbc', 'plt', 'rdw'];
const RANGE_KEYS = Object.keys(TH.parameters);
const ROLES = ['hematologist', 'pathologist', 'physician', 'pediatrician', 'obstetrician', 'resident', 'lab_scientist', 'other'];
const CONFIRMED = ['iron_studies', 'hplc', 'b12_folate', 'hemolysis_workup', 'marrow', 'response_to_treatment', 'clinical', 'other'];
const PATTERNS = Engine.PATTERN_IDS;
const PER_IP_PER_HOUR = 30;
const IP_HASH_DAYS = 30;
// Same checks as the page; the server repeats them because the page can be bypassed.
const ID_PATTERNS = [
  [/[^\s@]+@[^\s@]+\.[a-z]{2,}/i, 'an email address'],
  [/\b\d{4}\s?\d{4}\s?\d{4}\b/, 'a 12-digit number'],
  [/(?:\+?\d[\d\s-]{8,}\d)/, 'a long number'],
  [/\b\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4}\b/, 'a date'],
  [/\b(MRN|UHID|IPD|OPD|CR\s?No|IP\s?No|reg(istration)?\.?\s?no|patient\s+name|DOB|date\s+of\s+birth|aadhaa?r|bed\s?no|ward)\b/i, 'an identifier keyword']
];
Engine.setDefaultThresholds(TH);

export function feedbackRoutes(h) {
  const { json, fail, clean, readJson, sha256hex, randomHex, nowIso, checkTurnstile, allowedHosts, audit, EMAIL_RE } = h;
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const oneOf = (v, list) => (typeof v === 'string' && list.includes(v) ? v : null);

  function parseCase(c) {
    if (!c || typeof c !== 'object') throw new Error('Missing case.');
    const group = oneOf(c.group, Object.keys(TH.groups));
    if (!group || TH.groups[group].unsupported) throw new Error('Unsupported patient group.');
    if (!c.values || typeof c.values !== 'object' || Array.isArray(c.values)) throw new Error('Missing values.');
    const values = {};
    for (const [k, v] of Object.entries(c.values)) {
      if (!VALUE_KEYS.includes(k)) throw new Error(`Unknown value "${String(k).slice(0, 20)}".`);
      if (v === null) continue;
      if (!isNum(v)) throw new Error(`Value ${k} is not a number.`);
      const [lo, hi] = TH.plausibility[k];
      if (v < Math.min(0, lo) || v > hi) throw new Error(`Value ${k} is outside the plausible range.`);
      values[k] = v;
    }
    for (const k of ['hb', 'hct', 'mcv', 'retic']) if (!(k in values)) throw new Error(`Missing core value ${k}.`);
    const labRanges = {};
    for (const [k, r] of Object.entries(c.labRanges || {})) {
      if (!RANGE_KEYS.includes(k)) throw new Error(`Unknown range "${String(k).slice(0, 20)}".`);
      if (!Array.isArray(r) || r.length !== 2 || !r.every(x => x === null || (isNum(x) && x >= 0 && x <= 10000))) throw new Error(`Range ${k} is malformed.`);
      if (r[0] !== null && r[1] !== null && r[0] > r[1]) throw new Error(`Range ${k}: lower limit is above upper limit.`);
      labRanges[k] = [r[0], r[1]];
    }
    const o = c.options || {};
    const options = { anemiaDefinition: o.anemiaDefinition === 'who2024' ? 'who2024' : 'lab', crcMode: o.crcMode === 'groupAdjusted' ? 'groupAdjusted' : 'standard45' };
    return { group, values, labRanges, options, analyzer: clean(c.analyzer, 80) || null, input: parseInput(c.input) };
  }

  const METHODS = ['manual', 'paste', 'text', 'csv', 'hl7', 'fhir', 'pdf', 'pdf-ocr', 'image'];
  const P_ALL = [...VALUE_KEYS, 'arc'];
  function parseInput(x) {
    if (!x || typeof x !== 'object') return { method: 'manual' };
    const keys = a => (Array.isArray(a) ? a.filter(k => P_ALL.includes(k)).slice(0, 12) : []);
    const out = { method: oneOf(x.method, METHODS) || 'manual' };
    if (out.method === 'manual') return out;
    out.extractorVersion = clean(x.extractorVersion, 20) || null;
    for (const k of ['extracted', 'corrected', 'added', 'inferredUnits', 'rangesOnReport', 'lowConfidence']) out[k] = keys(x[k]);
    out.reportUnits = {};
    for (const [k, u] of Object.entries(x.reportUnits || {})) if (P_ALL.includes(k) && typeof u === 'string' && /^[\w^%/.‰-]{1,20}$/.test(u)) out.reportUnits[k] = u;
    out.consistencyWarnings = Number.isInteger(x.consistencyWarnings) && x.consistencyWarnings >= 0 && x.consistencyWarnings < 50 ? x.consistencyWarnings : 0;
    return out;
  }

  function identifierHits(fields) {
    const hits = [];
    for (const [name, v] of Object.entries(fields)) if (v) for (const [re, why] of ID_PATTERNS) if (re.test(v)) hits.push(`${name} contains ${why}`);
    return hits;
  }

  async function handleFeedback(request, env) {
    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    let b; try { b = await readJson(request, 40000); } catch { return fail(400, 'Invalid request.'); }
    if (b.schema !== SCHEMA) return fail(400, 'Unsupported feedback format. Reload the calculator.');
    if (env.FEEDBACK_TURNSTILE !== 'off' && !(await checkTurnstile(env, b.turnstileToken, ip, allowedHosts(env, request)))) return fail(400, 'Bot check failed. Reload and try again.');
    const consent = b.consent || {};
    const termsVersion = clean(consent.termsVersion, 20);
    if (consent.noIdentifiers !== true || consent.termsAccepted !== true || !/^\d{4}-\d{2}-\d{2}$/.test(termsVersion)) return fail(400, 'Both confirmation boxes must be ticked.');
    let cs; try { cs = parseCase(b.case); } catch (e) { return fail(400, e.message); }
    const v = b.verdict || {};
    if (typeof v.agree !== 'boolean') return fail(400, 'Choose Agree or Disagree.');
    const rv = b.reviewer || {};
    const rec = {
      agree: v.agree ? 1 : 0,
      suggested: v.suggestedPatternId === 'other' ? 'other' : oneOf(v.suggestedPatternId, PATTERNS),
      finalDiagnosis: clean(v.finalDiagnosis, 160) || null, confirmedBy: oneOf(v.confirmedBy, CONFIRMED),
      comment: clean(v.comment, 1000) || null, role: oneOf(rv.role, ROLES), country: clean(rv.country, 60) || null,
      email: clean(rv.contactEmail, 254).toLowerCase() || null
    };
    if (rec.email && !EMAIL_RE.test(rec.email)) return fail(400, 'The follow-up email does not look valid.');
    const hits = identifierHits({ 'Final diagnosis': rec.finalDiagnosis, Comment: rec.comment, Country: rec.country, Analyzer: cs.analyzer });
    if (hits.length) return fail(422, 'Possible patient identifier: ' + hits.join('; ') + '. Remove it and send again.');

    const ipHash = await sha256hex(`${env.IP_SALT || ''}:fb:${ip}`);
    const hourAgo = new Date(Date.now() - 3600000).toISOString();
    const n = await env.DB.prepare('SELECT COUNT(*) AS c FROM feedback WHERE ip_hash=? AND received_at>?').bind(ipHash, hourAgo).first();
    if (n && n.c >= PER_IP_PER_HOUR) return fail(429, 'Too many feedback messages from this network in the last hour. Try again later.');

    // Re-calculate with the server's engine, so stored labels never depend on an altered page.
    const server = Engine.evaluate({ group: cs.group, ...cs.values }, { labRanges: cs.labRanges, ...cs.options, thresholds: TH });
    if (!server.valid) return fail(400, 'These values do not give a result.');
    const eng = b.engine || {};
    const buildHash = clean(eng.buildHash, 64).toLowerCase() || null;
    const current = env.CURRENT_BUILD_HASH && buildHash === env.CURRENT_BUILD_HASH.toLowerCase() ? 1 : 0;
    const clientPattern = oneOf(b.result && b.result.patternId, PATTERNS);
    const clientResult = JSON.stringify(b.result || null).slice(0, 8000);
    const serverResult = JSON.stringify({ patternId: server.pattern.id, rule: server.pattern.rule, severity: server.severity.id, metrics: server.metrics,
      flags: server.flags, pitfalls: server.pitfalls.map(p => p.id), rangesFromFallback: server.rangesFromFallback, engineVersion: server.engineVersion, thresholdsVersion: server.thresholdsVersion });
    const id = randomHex(16);
    await env.DB.prepare(`INSERT INTO feedback (id, received_at, schema, terms_version, status, build_hash, current_build, app_version, engine_version, thresholds_version,
      patient_group, values_json, lab_ranges_json, options_json, analyzer, client_pattern_id, client_result_json, server_pattern_id, server_result_json, server_agrees,
      agree, suggested_pattern_id, final_diagnosis, confirmed_by, comment, reviewer_role, reviewer_country, contact_email, ip_hash, input_json)
      VALUES (?,?,?,?, 'received', ?,?,?,?,?, ?,?,?,?,?, ?,?,?,?,?, ?,?,?,?,?, ?,?,?,?,?)`)
      .bind(id, nowIso(), SCHEMA, termsVersion, buildHash, current, clean(eng.appVersion, 20) || null, clean(eng.engineVersion, 20) || null, clean(eng.thresholdsVersion, 20) || null,
        cs.group, JSON.stringify(cs.values), JSON.stringify(cs.labRanges), JSON.stringify(cs.options), cs.analyzer, clientPattern, clientResult, server.pattern.id, serverResult,
        clientPattern === server.pattern.id ? 1 : 0, rec.agree, rec.suggested, rec.finalDiagnosis, rec.confirmedBy, rec.comment, rec.role, rec.country, rec.email, ipHash, JSON.stringify(cs.input)).run();
    return json({ ok: true, id, serverAgrees: clientPattern === server.pattern.id, currentBuild: !!current });
  }

  // Public: aggregate counts only (no free text, no ids, no values).
  async function handleSummary(env) {
    const cur = (env.CURRENT_BUILD_HASH || '').toLowerCase();
    const rows = (await env.DB.prepare("SELECT server_pattern_id AS pattern, COUNT(*) AS total, SUM(agree) AS agree FROM feedback WHERE status='received' AND build_hash=? GROUP BY server_pattern_id ORDER BY total DESC").bind(cur).all()).results;
    const all = await env.DB.prepare("SELECT COUNT(*) AS total, SUM(agree) AS agree FROM feedback WHERE status='received'").first();
    return json({ ok: true, buildHash: cur || null, currentBuild: rows.map(r => ({ pattern: r.pattern, total: r.total, agree: r.agree || 0, disagree: r.total - (r.agree || 0) })),
      allBuilds: { total: all.total, agree: all.agree || 0 } }, 200, { 'Cache-Control': 'public, max-age=300' });
  }

  function exportRecord(r, includeContact) {
    const sr = r.server_result_json ? JSON.parse(r.server_result_json) : null;
    const out = {
      schema: EXPORT_SCHEMA, id: r.id, receivedAt: r.received_at, status: r.status, termsVersion: r.terms_version,
      build: { hash: r.build_hash, current: !!r.current_build, appVersion: r.app_version, engineVersion: r.engine_version, thresholdsVersion: r.thresholds_version },
      case: { group: r.patient_group, units: 'conventional', values: JSON.parse(r.values_json), labRanges: JSON.parse(r.lab_ranges_json), options: JSON.parse(r.options_json), analyzer: r.analyzer,
        input: r.input_json ? JSON.parse(r.input_json) : { method: 'manual' } },
      tool: { clientPatternId: r.client_pattern_id, serverPatternId: r.server_pattern_id, serverAgreesWithClient: r.server_agrees === null ? null : !!r.server_agrees, server: sr },
      label: { clinicianAgrees: !!r.agree, suggestedPatternId: r.suggested_pattern_id, finalDiagnosis: r.final_diagnosis, confirmedBy: r.confirmed_by, comment: r.comment },
      reviewer: { role: r.reviewer_role, country: r.reviewer_country }
    };
    if (includeContact) out.reviewer.contactEmail = r.contact_email;
    return out;
  }
  const csvCell = v => {
    if (v === null || v === undefined) return '';
    let s = String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // spreadsheet formula injection guard
    return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  function toCsv(recs, includeContact) {
    const cols = ['id', 'receivedAt', 'termsVersion', 'buildHash', 'currentBuild', 'engineVersion', 'thresholdsVersion', 'group',
      ...VALUE_KEYS, ...RANGE_KEYS.flatMap(k => [k + '_lo', k + '_hi']), 'anemiaDefinition', 'crcMode', 'analyzer',
      'clientPatternId', 'serverPatternId', 'serverAgreesWithClient', 'serverSeverity', 'serverRpi', 'serverArc',
      'clinicianAgrees', 'suggestedPatternId', 'finalDiagnosis', 'confirmedBy', 'comment', 'reviewerRole', 'reviewerCountry', 'inputMethod', 'readFromReport', 'correctedByClinician', ...(includeContact ? ['contactEmail'] : [])];
    const lines = [cols.join(',')];
    for (const x of recs) {
      const s = x.tool.server || {};
      const row = [x.id, x.receivedAt, x.termsVersion, x.build.hash, x.build.current ? 1 : 0, x.build.engineVersion, x.build.thresholdsVersion, x.case.group,
        ...VALUE_KEYS.map(k => x.case.values[k]), ...RANGE_KEYS.flatMap(k => (x.case.labRanges[k] || [null, null])),
        x.case.options.anemiaDefinition, x.case.options.crcMode, x.case.analyzer, x.tool.clientPatternId, x.tool.serverPatternId,
        x.tool.serverAgreesWithClient === null ? '' : (x.tool.serverAgreesWithClient ? 1 : 0), s.severity, s.metrics ? s.metrics.rpi : '', s.metrics ? s.metrics.arc : '',
        x.label.clinicianAgrees ? 1 : 0, x.label.suggestedPatternId, x.label.finalDiagnosis, x.label.confirmedBy, x.label.comment, x.reviewer.role, x.reviewer.country,
        x.case.input.method, (x.case.input.extracted || []).join(' '), (x.case.input.corrected || []).join(' '),
        ...(includeContact ? [x.reviewer.contactEmail] : [])];
      lines.push(row.map(csvCell).join(','));
    }
    return lines.join('\r\n') + '\r\n';
  }

  async function handleAdmin(request, env, url, admin) {
    const path = url.pathname;
    if (path === '/api/admin/feedback' && request.method === 'GET') {
      const limit = Math.min(500, Math.max(1, Number(url.searchParams.get('limit')) || 100));
      const rows = (await env.DB.prepare("SELECT id, received_at, status, patient_group, client_pattern_id, server_pattern_id, server_agrees, agree, suggested_pattern_id, final_diagnosis, confirmed_by, comment, reviewer_role, reviewer_country, current_build, contact_email IS NOT NULL AS has_contact FROM feedback ORDER BY received_at DESC LIMIT ?").bind(limit).all()).results;
      const stats = (await env.DB.prepare("SELECT server_pattern_id AS pattern, COUNT(*) AS total, SUM(agree) AS agree FROM feedback WHERE status='received' GROUP BY server_pattern_id ORDER BY total DESC").all()).results;
      return json({ ok: true, admin, items: rows, stats });
    }
    if (path === '/api/admin/feedback/export' && request.method === 'GET') {
      const format = url.searchParams.get('format') === 'csv' ? 'csv' : 'jsonl';
      const includeContact = url.searchParams.get('includeContact') === '1';
      const since = clean(url.searchParams.get('since'), 30);
      const rows = (await env.DB.prepare("SELECT * FROM feedback WHERE status='received' AND received_at>=? ORDER BY received_at ASC").bind(since || '0000').all()).results;
      const recs = rows.map(r => exportRecord(r, includeContact));
      await audit(env, admin, 'feedback_export', null, { count: recs.length, format, includeContact, since: since || null });
      const stamp = nowIso().replace(/[:.]/g, '-');
      const body = format === 'csv' ? toCsv(recs, includeContact) : recs.map(r => JSON.stringify(r)).join('\n') + (recs.length ? '\n' : '');
      return new Response(body, { status: 200, headers: {
        'Content-Type': format === 'csv' ? 'text/csv; charset=utf-8' : 'application/x-ndjson; charset=utf-8',
        'Content-Disposition': `attachment; filename="retic-feedback-${stamp}.${format}"`, 'Cache-Control': 'no-store' } });
    }
    if (path === '/api/admin/feedback/delete' && request.method === 'POST') {
      const b = await readJson(request);
      const id = clean(b.id, 40), reason = clean(b.reason, 200);
      if (!/^[0-9a-f]{32}$/.test(id)) return fail(400, 'Give the 32-character feedback reference.');
      if (!reason) return fail(400, 'Give a reason (e.g. "sender asked", "identifier found").');
      const r = await env.DB.prepare("UPDATE feedback SET status='deleted', values_json='{}', lab_ranges_json='{}', client_result_json=NULL, server_result_json=NULL, final_diagnosis=NULL, comment=NULL, analyzer=NULL, reviewer_country=NULL, contact_email=NULL, ip_hash=NULL, deleted_at=?, deleted_by=?, delete_reason=? WHERE id=? AND status<>'deleted'")
        .bind(nowIso(), admin, reason, id).run();
      if (!r.meta || !r.meta.changes) return fail(404, 'No such feedback, or already deleted.');
      await audit(env, admin, 'feedback_delete', null, { id, reason });
      return json({ ok: true });
    }
    return null;
  }

  async function purge(env) {
    const cutoff = new Date(Date.now() - IP_HASH_DAYS * 86400000).toISOString();
    await env.DB.prepare('UPDATE feedback SET ip_hash=NULL WHERE ip_hash IS NOT NULL AND received_at<?').bind(cutoff).run();
  }

  return { handleFeedback, handleSummary, handleAdmin, purge, exportRecord, toCsv };
}
