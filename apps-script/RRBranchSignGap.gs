/* ── Block 49 · the cover-gap picture on the client's sign page ──────────────
 *
 * Paste at the very bottom of RRBranchJourney.gs (below block 48), Save, then
 * Deploy → Manage deployments → pencil → New version. It adds no new file.
 *
 * Redefines: rrbD47Open_ — by wrapping it, so block 47 still does all the work.
 * The only change: a full fact find's reply also carries
 *     gap: { need: <total need>, short: <still to cover> }
 * read off the same row (totalNeed_calc and insuranceNeed_calc, which the form
 * saves on submit). sign.html draws its "need in one picture" card from it.
 * An advice-only file, or a row with no need worked out, sends nothing, and the
 * page simply shows no card. Pasting it twice is harmless.
 *
 * Check it: run rrbBlock49SelfCheck() in the editor.
 */
var rrbB49_prevOpen = (String(rrbD47Open_).indexOf('B49-signgap') > -1) ? rrbB49_prevOpen : rrbD47Open_;

rrbD47Open_ = function (p) {
  /* B49-signgap */
  var r = rrbB49_prevOpen(p);
  if (!r || !r.ok || r.adviceOnly) return r;
  try {
    var chk = rrbVerifyToken(_str(p.t));
    if (!chk || !chk.ok) return r;
    var sheet = ffGetOrCreateRevisedTab_();
    var headers = ffEnsureHeaders_(sheet);
    var row = ffFindRowBySubmissionId_(sheet, headers, chk.payload.id);
    if (!row || row < 0) return r;
    var d = ffReadRow_(sheet, headers, row);
    var num = function (v) { var n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, '')); return isFinite(n) ? n : 0; };
    var need = num(d.totalNeed_calc || d.totalNeed);
    var short = num(d.insuranceNeed_calc || d.insuranceNeed);
    if (need > 0) r.gap = { need: Math.round(need), short: Math.round(Math.max(0, Math.min(need, short))) };
  } catch (e) { /* the page works without the picture */ }
  return r;
};

function rrbBlock49SelfCheck() {
  var live = String(rrbD47Open_).indexOf('B49-signgap') > -1;
  var under = typeof rrbB49_prevOpen === 'function' && String(rrbB49_prevOpen).indexOf('B49-signgap') === -1;
  var msg = live && under
    ? 'OK: block 49 is the rrbD47Open_ running, wrapped round block 47. Client sign pages now get the cover-gap picture.'
    : 'NOT OK: ' + (!live ? 'a later copy of rrbD47Open_ is winning over block 49.' : 'block 49 is wrapped round itself; paste it once, at the bottom.');
  Logger.log(msg);
  return msg;
}
