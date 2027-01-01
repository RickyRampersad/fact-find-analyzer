/**
 * ServiceLook.gs: the client's address and phone for the foot of the Service questionnaire (HELP 868). In the "Service Questioneer" project.
 *
 * WHY (29 December 2026, Ricky Rampersad): nothing is asked twice, and the agent only has to prepare the form in DocuSign.
 *
 * HOW
 *   1. factfind360.com/service-form asks with a proof made from the desk's own key: the agent's number, the policy numbers and the
 *      client's name as typed. Only the hash of that proof is here, and it opens nothing.
 *   2. Without the key (a client on the web page) it sends a random one-time name instead. This script then collects the question from
 *      factfind360.com, at the one address written below. It works once, for a minute. A name nobody issued collects nothing.
 *   3. It answers only when the policy is served by that agent (the branch manager sees every client of the branch) and the name on
 *      the Branch Portfolio is the same person. Anything else answers "not found", with no reason, so nobody learns whose client it is.
 *   3b. Asked for the type of policy (31 December 2026), it answers with the plan code and the year of issue only, and only when it is sure who is
 *      asking: their WhatsApp number is one the branch has for that client, or they gave the year they were born. No address, phone or birth year goes back.
 *   The Branch Portfolio takes too long to open while somebody waits, so the few columns this needs are kept in the script cache,
 *   in 100 small parts, by help868Warm once an hour. Nothing is written anywhere else, and nothing here is logged.
 *
 * TO SWITCH OFF  set ON: false and publish, or go back to the version before. The form then leaves the address and phone blank.
 */
var SVL = { ON: true, ERRAND: 'https://factfind360.com/service-form/errand/', KEY: 'svl.v2.', TTL: 21600, ALL: ['A427'], PARTS: 100, GID: 403453171, PROOF: 'f20e9d0d3eb33a751b17c00b6093e749028df6862c9629ff5bfe9b434785cfb2',   // the tab "Branch Portfolio"
  PRACTICE: ['1000000001', ['JANE MARIE TEST DOE', '*', 'LP 1 SAMPLE STREET', 'EXAMPLE GARDENS', 'CHAGUANAS', '868-555-0100', '', '', 'FCT651', '2020', '1985', '']],   // a made-up client any agent may practise with
  COLS: { pol: 'POLICY_ID', nm: 'CLIENT_FULL_NAME', ag: 'SERVICING_AGENT_ID', wr: 'WRITING_AGENT_ID', a1: 'ADDRESS_LINE_1', a2: 'ADDRESS_LINE_2', city: 'CITY', cell: 'CELL_PHONE', home: 'HOME_PHONE', work: 'BUSINESS_PHONE', plan: 'PLAN_CODE', yr: 'ISSUE_YEAR', dob: 'DATE_OF_BIRTH', cel2: 'CELL_PHONE_2' } };

function svlOut_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function svlLook_(b) {
  try {
    if (SVL.ON && b && b.look && svlSha_(String(b.proof || '')) === SVL.PROOF) return svlOut_(svlFind_(b.look.no, b.look.pols, b.look.name, b.look.plan));
    return svlOut_(svlTry_(String(b && b.ref || '')));
  } catch (e) { return svlOut_({ ok: false }); }
}
function svlSha_(t) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, t).map(function (x) { return ('0' + (x & 255).toString(16)).slice(-2); }).join(''); }
function svlPol_(s) { return String(s == null ? '' : s).toUpperCase().replace(/[^A-Z0-9]/g, ''); }
function svlNo_(s) { var m = /(\d+)\s*$/.exec(String(s || '').trim()); return m ? 'A' + m[1].replace(/^0+/, '') : ''; }
function svlPart_(pol) { var h = 0; for (var i = 0; i < pol.length; i++) h = (h * 31 + pol.charCodeAt(i)) % 100003; return h % SVL.PARTS; }

function svlTry_(ref) {
  if (!SVL.ON || !/^[a-f0-9]{48}$/.test(ref)) return { ok: false };
  var res = UrlFetchApp.fetch(SVL.ERRAND + ref, { method: 'post', payload: '', followRedirects: false, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return { ok: false };
  var job = JSON.parse(res.getContentText()), q = job && job.ok === true && job.look; if (!q) return { ok: false };
  return svlFind_(q.no, q.pols, q.name, q.plan);
}
function svlFind_(agent, pols, name, ask) {
  var no = svlNo_(agent); if (!no || !Array.isArray(pols)) return { ok: false };
  for (var i = 0; i < pols.length && i < 6; i++) {
    var p = svlPol_(pols[i]), part = p && svlRead_(svlPart_(p)), r = part && part[p]; if (!r) continue;
    if (SVL.ALL.indexOf(no) < 0 && r[1] !== no && r[1] !== '*') continue;
    if (!help868SameName_(r[0], name)) continue;
    if (ask) return svlSure_(r, ask) ? { ok: true, found: true, sure: true, pol: p, plan: r[8], yr: r[9] } : { ok: true, found: true, sure: false };
    return { ok: true, found: true, a1: r[2], a2: r[3], city: r[4], cell: r[5], home: r[6], work: r[7] };
  }
  return { ok: true, found: false };
}
/* ask = { phone, born }: the number they are writing from, or the year of birth they gave. */
function svlSure_(r, ask) {
  var tail = function (x) { x = String(x || '').replace(/\D/g, ''); return x.length >= 7 ? x.slice(-7) : ''; }, ph = tail(ask.phone);
  if (ph && [r[5], r[6], r[7], r[11]].some(function (x) { return tail(x) === ph; })) return true;
  return /^(19|20)\d\d$/.test(String(ask.born || '')) && String(ask.born) === r[10];
}
function svlRead_(n) {
  var c = CacheService.getScriptCache(), t = c.get(SVL.KEY + n);
  if (t == null && !c.get(SVL.KEY + 'busy')) { svlWarm(); t = c.get(SVL.KEY + n); }
  return t ? JSON.parse(t) : null;
}
/** With help868Warm, once an hour: the list itself changes once a day. The parts stay for six hours, so an answer is always there. */
function svlHourly() { if (SVL.ON && !CacheService.getScriptCache().get(SVL.KEY + 'done')) svlWarm(); }
/** The one tab is fetched as plain text. Opening the whole workbook takes minutes when others are reading it. */
function svlGrid_() {
  var r = UrlFetchApp.fetch('https://docs.google.com/spreadsheets/d/' + tBookId_() + '/export?format=csv&gid=' + SVL.GID, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('The client list answered ' + r.getResponseCode());
  return Utilities.parseCsv(r.getContentText('UTF-8'));
}
function svlWarm() {
  var c = CacheService.getScriptCache(); c.put(SVL.KEY + 'busy', '1', 300);
  var v = svlGrid_(), h = v[0].map(function (x) { return String(x).trim().toUpperCase(); }), ix = {}, parts = [], put = {}, n = 0;
  Object.keys(SVL.COLS).forEach(function (k) { ix[k] = h.indexOf(SVL.COLS[k]); });
  if (ix.pol < 0 || ix.nm < 0 || ix.ag < 0) throw new Error('The client list has other headings');
  for (var j = 0; j < SVL.PARTS; j++) parts.push({});
  v.slice(1).forEach(function (r) {
    var t = function (k) { return ix[k] < 0 ? '' : String(r[ix[k]] == null ? '' : r[ix[k]]).replace(/\s+/g, ' ').trim(); }, p = svlPol_(t('pol')); if (!p) return;
    n++; parts[svlPart_(p)][p] = [t('nm'), svlNo_(t('ag') || t('wr')), t('a1'), t('a2'), t('city'), t('cell'), t('home'), t('work'), t('plan'), t('yr'), (/\b(19|20)\d\d\b/.exec(t('dob')) || [''])[0], t('cel2')];
  });
  parts[svlPart_(SVL.PRACTICE[0])][SVL.PRACTICE[0]] = SVL.PRACTICE[1];
  parts.forEach(function (x, i) { put[SVL.KEY + i] = JSON.stringify(x); });
  c.putAll(put, SVL.TTL); c.put(SVL.KEY + 'done', '1', 3600); c.remove(SVL.KEY + 'busy');
  return n;
}
/** Run by hand: how many policies are held and how long it took. No names. */
function svlCheck() { var t = Date.now(), n = svlWarm(), a = Date.now(); svlRead_(5); console.log('policies ' + n + ', loaded in ' + (a - t) + ' ms, one part read in ' + (Date.now() - a) + ' ms'); }
