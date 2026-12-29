/**
 * ServiceLook.gs: the client's address and phone for the foot of the Service questionnaire (HELP 868). In the "Service Questioneer" project.
 *
 * WHY (29 December 2026, Ricky Rampersad): nothing is asked twice, and the agent only has to prepare the form in DocuSign.
 *
 * HOW
 *   1. factfind360.com/service-form calls this project with { action: 'svcform.look', ref: <random one-time name> }. The call is trusted for nothing.
 *   2. This script goes back to factfind360.com, to the one address written below, and collects the question, which works once, for a
 *      minute: the agent's number, the policy numbers and the client's name as typed. A name nobody issued collects nothing.
 *   3. It answers only when the policy is served by that agent (the branch manager sees every client of the branch) and the name on
 *      the Branch Portfolio is the same person. Anything else answers "not found", with no reason, so nobody learns whose client it is.
 *   The Branch Portfolio takes too long to open while somebody waits, so the few columns this needs are kept in the script cache,
 *   in 100 small parts, by help868Warm every ten minutes. Nothing is written anywhere else, and nothing here is logged.
 *
 * TO SWITCH OFF  set ON: false and publish, or go back to the version before. The form then leaves the address and phone blank.
 */
var SVL = { ON: true, ERRAND: 'https://factfind360.com/service-form/errand/', KEY: 'svl.v1.', TTL: 21600, ALL: ['A427'], PARTS: 100,
  COLS: { pol: 'POLICY_ID', nm: 'CLIENT_FULL_NAME', ag: 'SERVICING_AGENT_ID', wr: 'WRITING_AGENT_ID', a1: 'ADDRESS_LINE_1', a2: 'ADDRESS_LINE_2', city: 'CITY', cell: 'CELL_PHONE', home: 'HOME_PHONE', work: 'BUSINESS_PHONE' } };

function svlOut_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function svlLook_(ref) { try { return svlOut_(svlTry_(String(ref || ''))); } catch (e) { return svlOut_({ ok: false }); } }
function svlPol_(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function svlNo_(s) { var m = /(\d+)\s*$/.exec(String(s || '').trim()); return m ? 'A' + m[1].replace(/^0+/, '') : ''; }
function svlPart_(pol) { var h = 0; for (var i = 0; i < pol.length; i++) h = (h * 31 + pol.charCodeAt(i)) % 100003; return h % SVL.PARTS; }

function svlTry_(ref) {
  if (!SVL.ON || !/^[a-f0-9]{48}$/.test(ref)) return { ok: false };
  var res = UrlFetchApp.fetch(SVL.ERRAND + ref, { method: 'post', payload: '', followRedirects: false, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { ok: false };
  var job = JSON.parse(res.getContentText()), q = job && job.ok === true && job.look; if (!q) return { ok: false };
  return svlFind_(q.no, q.pols, q.name);
}
function svlFind_(agent, pols, name) {
  var no = svlNo_(agent); if (!no || !Array.isArray(pols)) return { ok: false };
  for (var i = 0; i < pols.length && i < 6; i++) {
    var p = svlPol_(pols[i]), part = p && svlRead_(svlPart_(p)), r = part && part[p]; if (!r) continue;
    if (SVL.ALL.indexOf(no) < 0 && r[1] !== no) continue;
    if (!help868SameName_(r[0], name)) continue;
    return { ok: true, found: true, a1: r[2], a2: r[3], city: r[4], cell: r[5], home: r[6], work: r[7] };
  }
  return { ok: true, found: false };
}
function svlRead_(n) {
  var c = CacheService.getScriptCache(), t = c.get(SVL.KEY + n);
  if (t == null) { svlWarm(); t = c.get(SVL.KEY + n); }
  return t ? JSON.parse(t) : null;
}
/** Every ten minutes with help868Warm. The parts are replaced one by one, so an answer is always there. */
function svlWarm() {
  var ss = help868Book_(), sh = ss && ss.getSheetByName('Branch Portfolio'); if (!sh) return 0;
  var k = help868Cols_(sh, SVL.COLS); if (!k || !k.pol || !k.nm || !k.ag) return 0;
  var parts = [], put = {}, n = 0, t = function (c, i) { return k[c] ? String(k[c][i] == null ? '' : k[c][i]).replace(/\s+/g, ' ').trim() : ''; };
  for (var j = 0; j < SVL.PARTS; j++) parts.push({});
  k.pol.forEach(function (v, i) { var p = svlPol_(v); if (!p) return; n++; parts[svlPart_(p)][p] = [t('nm', i), svlNo_(t('ag', i) || t('wr', i)), t('a1', i), t('a2', i), t('city', i), t('cell', i), t('home', i), t('work', i)]; });
  parts.forEach(function (x, i) { put[SVL.KEY + i] = JSON.stringify(x); });
  CacheService.getScriptCache().putAll(put, SVL.TTL);
  return n;
}
/** Run by hand: how many policies are held and how long it took. No names. */
function svlCheck() { var t = Date.now(), n = svlWarm(), a = Date.now(); svlRead_(5); console.log('policies ' + n + ', loaded in ' + (a - t) + ' ms, one part read in ' + (Date.now() - a) + ' ms'); }
