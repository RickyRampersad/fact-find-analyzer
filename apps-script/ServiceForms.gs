/**
 * ServiceForms.gs: sends the Service Desk's filled forms (HELP 868) into the agent's own WhatsApp chat.
 *
 * WHY (29 December 2026, Ricky Rampersad)
 *   The fact find already sends its PDF from this script, with the respond.io token kept in Script properties. The Service Desk
 *   uses the same way, so the token stays in this one place and nothing new has to be entered anywhere.
 *
 * HOW
 *   1. The site (factfind360.com/service-form) fills the form and keeps it for a few minutes under a random one-time name.
 *   2. It calls this script with ?svcform=<another random name>. The call itself is trusted for nothing.
 *   3. This script goes back to factfind360.com, to the one address written below, and collects the errand: which chat, which
 *      files. An errand works once, for a minute. A name nobody issued collects nothing, so nothing is sent.
 *   4. It checks that the chat carries the tag "Service Desk", or belongs to a client who is answering right now (their Route To
 *      starts with "busy-", which only the desk's own steps set), then sends the files there. An errand may also be words alone.
 *   No key, token, name, policy number or answer is in the call, in this file or in the log.
 *
 * WHAT IT DOES NOT TOUCH
 *   The fact find: no sheet, case, draft, lock, property or step of the Advisor Desk is read or changed.
 *   Only the token is shared, read from Script properties when it is needed. Every other call goes on to the project's own doPost, as before.
 *
 * TO SWITCH OFF  set the first line of SVC to ON: false and publish, or go back to the version before.
 * Every name here starts with svc.
 */
var SVC = {
  ON: true,
  ERRAND: 'https://factfind360.com/service-form/errand/',
  FILES: 'https://factfind360.com/service-form/f/',
  TAG: 'Service Desk',
  CHANNEL: 573325,                                  // HELP 868
  MAX_FILES: 3
};

var SVC_PREV_DOPOST_ = (typeof doPost === 'function') ? doPost : null;
doPost = function (e) {                                        // svcSend_, then as before: deskWebhook_ deskPickup_
  var p = (e && e.parameter) || {};
  if (p.svcform) return svcSend_(String(p.svcform));
  if (SVC_PREV_DOPOST_) return SVC_PREV_DOPOST_(e);
  return ContentService.createTextOutput('');
};

function svcSend_(ref) {
  var why = '';
  try { why = svcTry_(ref); } catch (err) { why = 'error'; Logger.log('svcSend_: %s', String(err && err.message || err).slice(0, 200)); }
  return ContentService.createTextOutput(JSON.stringify(why ? { ok: false, why: why } : { ok: true })).setMimeType(ContentService.MimeType.JSON);
}

/* Returns '' when everything went, or the reason it did not. */
function svcTry_(ref) {
  if (!SVC.ON) return 'off';
  if (!/^[a-f0-9]{48}$/.test(ref)) return 'not_allowed';
  var res = UrlFetchApp.fetch(SVC.ERRAND + ref, { method: 'post', payload: '', followRedirects: false, muteHttpExceptions: true });
  if (res.getResponseCode() !== 200) return 'no_errand';
  var job; try { job = JSON.parse(res.getContentText()); } catch (x) { return 'no_errand'; }
  if (!job || job.ok !== true) return 'no_errand';
  var chat = String(job.agent || ''), files = job.files || [];
  if (!/^\d{3,20}$/.test(chat) || !(files.length || job.text) || files.length > SVC.MAX_FILES) return 'bad_errand';
  for (var i = 0; i < files.length; i++) {
    if (!/^[a-f0-9]{48}$/.test(files[i].pick) || !/^[A-Za-z0-9-]{1,60}\.(pdf|png)$/.test(files[i].name)) return 'bad_errand';
  }
  var who = svcRio_('get', '/contact/id:' + chat);
  if (!who || !((who.tags || []).map(function (t) { return t && t.name || t; }).indexOf(SVC.TAG) > -1 || svcAnswering_(who))) return 'not_on_the_desk';
  if (!files.length) return svcPost_(chat, { type: 'text', text: String(job.text).slice(0, 4000) }) ? '' : 'not_taken';
  var last = null;
  for (var k = 0; k < files.length; k++) {
    last = svcPost_(chat, { type: 'attachment', attachment: { type: files[k].type === 'image' ? 'image' : 'file', url: SVC.FILES + files[k].pick + '/' + files[k].name } });
    if (!last) return 'not_taken';
  }
  Utilities.sleep(1200);                                       // WhatsApp says quickly when it will not take a file
  var seen = svcRio_('get', '/contact/id:' + chat + '/message/' + last), st = (seen && seen.status) || [];
  if (st.some(function (x) { return x && x.value === 'failed'; })) return 'failed';
  if (job.text) svcPost_(chat, { type: 'text', text: String(job.text).slice(0, 4000) });
  return '';
}
function svcAnswering_(who) { return (who.custom_fields || []).some(function (f) { return f && f.name === 'route_to' && /^busy-/.test(String(f.value || '')); }); }
function svcPost_(chat, message) {
  var r = svcRio_('post', '/contact/id:' + chat + '/message', { channelId: SVC.CHANNEL, message: message });
  return r && r.messageId || null;
}

function svcToken_() { var p = PropertiesService.getScriptProperties(); return String(p.getProperty('RESPONDIO_TOKEN') || p.getProperty('HELP868_RIO_TOKEN') || '').trim(); }
/* The one place the token is used, and only ever towards respond.io itself. */
function svcRio_(method, path, body) {
  var key = svcToken_(); if (!key) throw new Error('No respond.io token.');
  var opt = { method: method, muteHttpExceptions: true, followRedirects: false, headers: { Authorization: 'Bearer ' + key } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch('https://api.respond.io/v2' + path, opt), code = res.getResponseCode();
  if (code !== 200 && code !== 201) { Logger.log('svc respond.io %s: %s', method, code); return null; }
  try { return JSON.parse(res.getContentText() || '{}'); } catch (e) { return null; }
}

/** Safe to run by anyone helping: says what is ready. Shows no key and no name, and sends nothing. */
function svcCheck() {
  var out = ['Service Desk forms: ' + (SVC.ON ? 'on' : 'OFF'),
    'respond.io token: ' + (svcToken_() ? 'set' : 'MISSING'),
    'This file is asked first: ' + (String(doPost).indexOf('svcSend_') > -1),
    'The fact find still answers: ' + (String(SVC_PREV_DOPOST_).indexOf('deskWebhook_') > -1)];
  try { var r = UrlFetchApp.fetch('https://factfind360.com/service-form/check', { muteHttpExceptions: true });
        out.push('Site: ' + (/service-form ready/.test(r.getContentText()) ? 'answering' : 'NOT ANSWERING')); } catch (e) { out.push('Site: not reachable.'); }
  out.push('A made-up name sends nothing: ' + (svcTry_(new Array(49).join('0')) === 'no_errand'));
  Logger.log(out.join('\n'));
  return out.join('\n');
}
