/**
 * AdvisorDesk.gs — the Insurance Advisor Desk (respond.io, HELP 868) connected to FactFind360.   TEST CLIENTS ONLY
 *
 * WHY (26 December 2026, Ricky Rampersad)
 *   "you need to connect it to FactFind 360". When the advisor finishes, they preview the filled Guardian fact find
 *   (Version 2.0), full fact find or Quick review alike, then choose WhatsApp or email for the client's copy. The client
 *   reviews and approves, or asks for a change, which goes back to the advisor. Only after the client approves does the
 *   advisor download the typed form and send it by DocuSign. It is confidential: "Only the client and the agent can
 *   access and open that", and "no link goes to the client". So nothing is put in Drive with an open link.
 *
 * HOW THE PDF REACHES WHATSAPP WITHOUT AN OPEN LINK
 *   WhatsApp (respond.io) can only send a document it collects from a web address, and Apps Script cannot hand out a
 *   PDF. So this script keeps the form's answers for a few minutes under a random one-time token, and the site's
 *   desk-pdf function (factfind360.com/desk-pdf/<token>/<name>.pdf) fetches them back once, fills the blank form and
 *   returns the PDF. After one collection, or after ADVISOR_DESK_PDF_SECONDS, the token is gone and the address
 *   answers "not found". The email copy is attached directly; no address is involved.
 *
 * WHAT respond.io POSTS HERE (address from deskCheck, ending ?desk=<key>)
 *   action preview       advisor's Preview: fill the form, send the PDF into the advisor's chat, email the advisor.
 *   action send_client   advisor chose how the client gets it: whatsapp (PDF + approval question) or email.
 *   action client_reply  the client's answer from the approval workflow: approved, or the change they asked for.
 *   action agent_approved the advisor says the client approved by email.
 *
 * WHILE TESTING (ADVISOR_DESK_LIVE is not "yes")
 *   Only respond.io contacts in ADVISOR_DESK_TEST_CONTACTS (Ricky's chat by default) are served, as advisor and as
 *   client. Every email goes to ADVISOR_DESK_TEST_TO. Every PDF and row says TEST. Nothing else in FactFind360 changes:
 *   no fact find tab, draft, wall, approval or signature is touched.
 *
 * INSTALL: see deskCheck. Every name here starts with desk.
 */
var DESK = {
  VERSION: '2026-12-26n',
  TAB: 'Advisor Desk (TEST)',
  HEAD: ['Case', 'Version', 'Saved', 'Action', 'Advisor contact', 'Advisor', 'Client', 'Client contact', 'Mode', 'Missing', 'PDF file', 'Sent', 'Result', 'Detail'],
  FOLDER: 'RR Branch Advisor Desk (TEST)',
  FORM_ID: '1qosdvXKL_fidwjT5h655Y1HGabTFpShM',      // the blank Guardian Fact Find V2.0, private in Ricky's Drive
  PDF_BASE: 'https://factfind360.com/desk-pdf/',
  PDF_SECONDS: 300,                                 // the one-time address lives at most this long
  PDF_PICKUPS: 1,                                   // and works this many times (WhatsApp collects once)
  TEST_CONTACTS: '571301696',
  TEST_TO: 'ricky.rampersad@myguardiangroup.com',
  RIO: 'https://api.respond.io/v2',
  APPROVAL_FIELD: 'advisor_approval_case',          // setting it starts the client approval workflow in respond.io
  SHEET_DEFAULT: '1iytBbnETQFRmkveDSxadjsAfN07aMTW9E2slcA5qaWI',
  TZ: 'America/Port_of_Spain',
  MAX_BODY: 60000
};

/* ── chained in front of whatever doPost the project already has ───────────────────────────────── */

var DESK_PREV_DOPOST_ = (typeof doPost === 'function') ? doPost : null;
doPost = function (e) {                                        // deskWebhook_ deskPickup_
  var p = (e && e.parameter) || {};
  if (p.deskpdf) return deskPickup_(e);
  if (p.desk) return deskWebhook_(e);
  if (DESK_PREV_DOPOST_) return DESK_PREV_DOPOST_(e);
  return ContentService.createTextOutput('');
};

/* The site's desk-pdf function collects one PDF's answers here. The token is the only key; it works once. */
function deskPickup_(e) {
  var token = String(e.parameter.deskpdf || '');
  if (!/^[A-Za-z0-9]{40,96}$/.test(token)) return deskOut_({ ok: false });
  var lock = LockService.getUserLock();                        // not the script lock: a preview may be waiting on this
  var item = null;
  try {
    lock.waitLock(10000);
    var cache = CacheService.getScriptCache(), key = 'deskpdf_' + token, raw = cache.get(key);
    if (raw) {
      item = JSON.parse(raw);
      item.left = (item.left || 1) - 1;
      var secs = Math.floor((item.until - Date.now()) / 1000);
      if (item.left > 0 && secs > 1) cache.put(key, JSON.stringify(item), secs); else cache.remove(key);
    }
  } catch (err) { Logger.log('deskPickup_: %s', err); } finally { try { lock.releaseLock(); } catch (x) {} }
  deskLog_(item ? item.caseId : '', item ? item.version : '', 'pdf collected', '', '', '', '', '', '', '', item ? (item.via || '') : '',
    item ? 'ok' : 'refused', 'token ' + token.slice(0, 6) + '… ' + String(e.parameter.ua || '').slice(0, 80));
  if (!item || !item.data) return deskOut_({ ok: false });
  var form = item.data.addendum ? '' : Utilities.base64Encode(DriveApp.getFileById(deskProp_('ADVISOR_DESK_FORM_ID') || DESK.FORM_ID).getBlob().getBytes());
  return deskOut_({ ok: true, form: item.data.addendum ? 'x' : form, fields: item.data.fields || {}, checks: item.data.checks || [], tag: item.data.tag, name: item.data.name,
    addendum: item.data.addendum || null, final: !!item.data.final });
}

/* ── respond.io ─────────────────────────────────────────────────────────────────────────────────── */

function deskWebhook_(e) {
  var secret = deskProp_('ADVISOR_DESK_SECRET');
  if (secret.length < 24 || String(e.parameter.desk) !== secret) return deskStop_('not_allowed', '', '');
  var raw = (e.postData && e.postData.contents) || '';
  if (raw.length > DESK.MAX_BODY) return deskStop_('too_large', '', raw.length);
  var b; try { b = JSON.parse(raw || '{}'); } catch (err) { return deskStop_('not_json', '', raw.slice(0, 60)); }
  var live = deskLive_();
  var contact = deskClean_(b.contactId || b.contact_id || b.id).replace(/\D+/g, '');
  if (!live && deskTesters_().indexOf(contact) < 0) return deskStop_('not_a_test_chat', contact, 'action ' + deskClean_(b.action).slice(0, 20));
  /* Everything else is read from the contact in respond.io, not from the post, so nothing typed can break it. */
  var who = deskRio_('get', '/contact/id:' + encodeURIComponent(contact));
  if (!who) return deskStop_('contact_not_found', contact, '');
  (who.custom_fields || []).forEach(function (f) { if (b[f.name] == null) b[f.name] = f.value == null ? '' : f.value; });
  b.advisorName = b.advisorName || deskClean_([who.firstName, who.lastName].join(' '));
  var action = deskClean_(b.action || b.advisor_desk_action || 'preview').toLowerCase();
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    if (action === 'preview') return deskOut_(deskPreview_(b, live));
    if (action === 'send_whatsapp' || action === 'send_email' || action === 'send_client') {
      if (action !== 'send_client') b.via = action === 'send_email' ? 'email' : 'whatsapp';
      var r = deskSendClient_(b, live);
      deskRioText_(contact, deskSaySend_(r, live));
      return deskOut_(r);
    }
    if (action === 'client_reply') return deskOut_(deskClientReply_(b, live));
    if (action === 'change_part' || action === 'change_add') return deskOut_(deskChange_(b, live, action));
    if (action === 'client_rating') return deskOut_(deskClientRating_(b, live));
    if (action === 'manager_page') return deskOut_(deskManagerPage_(b, live));
    if (action === 'manager_decision') return deskOut_(deskManagerDecision_(b, live));
    if (action === 'edit_open') {
      /* EDIT (26 Dec 2026): the Edit tap opens with what the client asked for, from the case, so it never depends on the assistant. */
      var ec = deskCurrentCase_(contact), asked = ec && ec.lastAsked && ec.status === 'change asked' ? String(ec.lastAsked) : '';
      var mgr = ec && ec.status === 'manager returned' ? String(ec.managerReason || 'No reason given') : '';
      var first = ec ? String(ec.client || '').trim().split(/\s+/)[0] : '';
      deskRioText_(contact, '✏️ *Edit*' + (ec ? ' (' + ec.client + ', version ' + ec.version + ')' : '') + '\n' +
        (asked ? '*' + first + ' asked for:*\n' + asked.split('\n').filter(String).map(function (x) { return '• ' + x; }).join('\n') + '\n\n' : '') +
        (mgr ? '*Your direct manager asked for:*\n• ' + mgr + '\n\n' : '') +
        'Tell me what to change, for example *income is 25,000 to 39,999* or *recommendation 1 premium is 650*. The new preview comes up when the part is done.');
      return deskOut_({ ok: true });
    }
    if (action === 'check_phone') {
      /* The client's WhatsApp number (26 Dec 2026, Ricky): seven digits, 868 added quietly; dashes, spaces, +1 or 868 typed anyway
         are fine when seven digits are left. A good number is written back as "868 678 1234" for the confirmation. */
      var ph = deskPhone_(b.advisor_client_phone);
      if (ph) deskRio_('put', '/contact/id:' + encodeURIComponent(contact), { custom_fields: [{ name: 'advisor_client_phone', value: ph.replace(/^\+1(868)(\d{3})(\d{4})$/, '$1 $2 $3') }] });
      return deskOut_({ ok: !!ph });
    }
    if (action === 'agent_approved') {
      var ar = deskAgentApproved_(b, live);
      deskRioText_(contact, ar.ok ? '✅ Marked as approved by your client (version ' + ar.version + ').\n\nNext: your direct manager checks it. The typed form for DocuSign comes to you once your manager approves.'
                                  : 'I could not find a draft to mark as approved. Say *preview* first.');
      return deskOut_(ar);
    }
    return deskOut_({ ok: false, reason: 'unknown_action' });
  } catch (err) {
    Logger.log('deskWebhook_: %s', err && err.stack || err);
    deskLog_('', '', action, contact, '', '', '', '', '', '', '', 'error', String(err && err.message || err).slice(0, 300));
    try { deskRioText_(contact, '⚠️ FactFind360 could not finish that just now, so nothing went to your client. Please try again in a minute' +
      (action === 'preview' ? ' by saying *preview*.' : '.')); } catch (x) {}
    return deskOut_({ ok: false, reason: 'error' });
  } finally {
    try { lock.releaseLock(); } catch (x) {}
  }
}

/* A call that stops before any work is logged (no key or answers kept), so the reason can be seen. */
function deskStop_(reason, contact, detail) {
  Logger.log('desk call stopped: %s %s %s', reason, contact, detail);
  try { deskLog_('', '', 'call stopped', contact, '', '', '', '', '', '', '', reason, String(detail || '').slice(0, 120)); } catch (e) {}
  return deskOut_({ ok: false, reason: reason });
}

/* ── 1. Preview: the advisor sees the filled form in their chat and in their email ─────────────── */

function deskPreview_(b, live) {
  var tag = live ? '' : 'TEST ';
  var advisor = deskClean_(b.contactId);
  var client = deskClean_(b.advisor_client_name) || 'Client not named';
  var values = deskFormValues_(b);
  var c = deskCase_(advisor, client);
  c.data = { fields: values.fields, checks: values.checks, tag: tag, name: deskFileName_(client, c.version) };
  c.missing = values.missing; c.summary = values.summary; c.status = 'previewed';
  c.addendum = values.addendum.map(function (x) { return String(x).slice(0, 400); }).slice(0, 40);
  c.advisorName = deskClean_(b.advisorName); c.advisorCode = deskAgentCode_(b);
  c.advisorEmail = deskClean_(b.advisorEmail); c.clientEmail = deskClean_(b.advisor_client_email);
  c.mode = deskClean_(b.advisor_ff_mode);
  c.clientSummary = deskClientSummary_(b);
  deskSaveCase_(c);

  var pdf = deskPdfBlob_(c, 'advisor email');                  // through the same one-time address, used here once
  var file = deskFolder_().createFile(pdf.copyBlob().setName(tag + c.data.name));   // private record copy, no sharing set
  var wa = deskSendPdf_(advisor, c, 'advisor chat');
  /* ADVISOR-ONLY ADDENDUM (26 Dec 2026, Ricky): the agent and the agent's direct manager only. Built from c.addendum,
     which no client path reads: the client's WhatsApp, the client's email and the DocuSign copy all use c.data. */
  var add = deskAddendumData_(c), addPdf = null, waAdd = false;
  try { addPdf = deskPdfBlobFrom_(add, c, 'advisor email addendum'); } catch (err) { Logger.log('addendum: %s', err); }
  waAdd = deskSendPdfFrom_(advisor, add, c, 'advisor chat addendum');
  var to = live ? c.advisorEmail : deskProp_('ADVISOR_DESK_TEST_TO') || DESK.TEST_TO;
  var manager = deskManager_(c.advisorName);
  if (to) MailApp.sendEmail({ to: to, subject: tag + 'Fact find draft for ' + client, htmlBody: deskAdvisorEmail_(c, live) +
      (live ? '' : '<p style="color:#a00">TEST: in live use, the agent\'s direct manager (' + deskEsc_(manager) + ') would be copied on this email. Nobody was copied.</p>'),
    attachments: addPdf ? [pdf, addPdf] : [pdf], name: 'Insurance Advisor Desk' });
  deskRioText_(advisor, (wa ? '📎 The filled Guardian form is above. It is in your email too.'
    : '⚠️ The form could not be added to this chat just now. It is in your email. Say *preview* to try again.') +
    (waAdd ? '\n🔒 The advisor-only addendum (workings and what is still to collect) is above too. It is for you and your manager, never the client.' : ''));
  deskLog_(c.id, c.version, 'preview', advisor, c.advisorName, client, '', c.mode, c.missing.join('; '), file.getId(),
    (wa ? 'WhatsApp PDF; ' : '') + (to ? 'email ' + (live ? 'advisor' : 'test address') : ''), 'ok', '');
  return { ok: true, caseId: c.id, version: c.version, whatsappPdf: wa, emailed: !!to, missing: c.missing.length };
}

/* ── 2. The advisor sends it to the client: WhatsApp (PDF, then the approval question) or email ─── */

function deskSendClient_(b, live) {
  var tag = live ? '' : 'TEST ';
  var advisor = deskClean_(b.contactId);
  var c = deskCurrentCase_(advisor);
  if (!c || !c.data) return { ok: false, reason: 'no_preview' };
  var via = /mail/i.test(deskClean_(b.via)) ? 'email' : 'whatsapp';
  var agent = c.advisorName || 'your agent';
  /* Date of birth asked just before Submit when the form has none (26 Dec 2026). The ID number is left for DocuSign. */
  var dob = deskClean_(b.advisor_client_dob).match(/^(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{4})$/);
  if (dob && +dob[1] <= 31 && +dob[2] <= 12) {
    c.data.fields['Date of Birth ddmmyyyy'] = ('0' + dob[1]).slice(-2) + '/' + ('0' + dob[2]).slice(-2) + '/' + dob[3];
    c.missing = (c.missing || []).filter(function (x) { return !/^Date of birth/.test(x); });
    c.addendum = (c.addendum || []).filter(function (x) { return !/^- Date of birth/.test(x); });
  }
  c.pendingChanges = [];
  if (via === 'whatsapp') {
    if (!deskClean_(b.advisor_client_phone)) return { ok: false, reason: 'no_phone' };
    var phone = deskPhone_(b.advisor_client_phone);
    if (!phone) return { ok: false, reason: 'phone' };
    var who = deskRio_('get', '/contact/phone:' + encodeURIComponent(phone));
    var clientId = who && who.id ? String(who.id) : '';
    if (!clientId) return { ok: false, reason: 'client_not_on_whatsapp_yet' };
    if (!live && deskTesters_().indexOf(clientId) < 0) return { ok: false, reason: 'client_not_a_test_chat' };
    var first = String(c.client || '').split(/\s+/)[0] || 'there';
    var upd = deskChangedText_(c, deskClean_(b.advisor_change_note));
    deskRioText_(clientId, (live ? '' : 'TEST. ') + 'Hello ' + first + '. ' + (upd ? 'Your agent, ' + agent + ', has updated your needs analysis.\n\n' + upd + '\n\nHere is the new summary.' : 'Here is a short summary of your needs analysis from your agent, ' + agent + '.') +
      (c.clientSummary ? '\n\n' + c.clientSummary : '') +
      '\n\n📎 The Guardian fact find attached is the full record you are approving.');
    var sent = deskSendPdf_(clientId, c, 'client chat');
    c.clientContact = clientId; c.clientPhone = phone; c.sentVia = 'whatsapp'; c.status = 'with client'; c.sentAt = Date.now();
    if (deskClean_(b.advisor_client_dob)) try { deskRio_('put', '/contact/id:' + encodeURIComponent(advisor), { custom_fields: [{ name: 'advisor_client_dob', value: '' }] }); } catch (x) {}
    if (upd) { c.lastAsked = ''; c.prevFields = null; c.managerAsked = false; try { deskRio_('put', '/contact/id:' + encodeURIComponent(advisor), { custom_fields: [{ name: 'advisor_change_note', value: '' }] }); } catch (x) {} }
    deskSaveCase_(c);
    deskRio_('put', '/contact/id:' + encodeURIComponent(clientId), { custom_fields: [{ name: DESK.APPROVAL_FIELD, value: c.id + '.v' + c.version + '.' + Utilities.formatDate(new Date(), DESK.TZ, 'ddHHmmss') }] });
    deskLog_(c.id, c.version, 'send client', advisor, c.advisorName, c.client, clientId, c.mode, '', '', 'WhatsApp', sent ? 'ok' : 'pdf not sent', phone.slice(0, 5) + '…');
    return { ok: sent, via: 'whatsapp', caseId: c.id, version: c.version, client: c.client, phone: phone, same: String(clientId) === String(advisor) };
  }
  var to = live ? c.clientEmail : deskProp_('ADVISOR_DESK_TEST_TO') || DESK.TEST_TO;
  if (!to) return { ok: false, reason: 'no_client_email' };
  var pdf = deskPdfBlob_(c, 'client email');
  MailApp.sendEmail({ to: to, subject: tag + 'Your needs analysis from ' + agent, htmlBody: deskClientEmail_(c, live), attachments: [pdf],
    name: agent + ' (Ricky Rampersad Branch)', replyTo: live ? c.advisorEmail || '' : '' });
  c.sentVia = 'email'; c.status = 'with client'; c.sentAt = Date.now(); deskSaveCase_(c);
  deskLog_(c.id, c.version, 'send client', advisor, c.advisorName, c.client, '', c.mode, '', '', 'email ' + (live ? 'client' : 'test address'), 'ok', '');
  return { ok: true, via: 'email', caseId: c.id, version: c.version, client: c.client };
}

/* What the advisor reads after choosing WhatsApp or email. */
function deskSaySend_(r, live) {
  if (r.ok && r.via === 'whatsapp') return '📤 Sent to ' + r.client + ' on WhatsApp at ' + String(r.phone).replace(/^\+1868(\d{3})(\d{4})$/, '868-$1-$2') +
    ': the draft (version ' + r.version + ') and the Approve or Ask for a change buttons. Their answer comes to you here.' +
    '\n\nOnce they approve, your direct manager checks it, and then the typed form for DocuSign comes to you.';
  if (r.ok && r.via === 'email') return '📧 Sent to ' + r.client + ' by email' + (live ? '' : ' (TEST: to the branch test address, not the client)') +
    ', version ' + r.version + '. When your client replies to approve, tap *Client approved*.';
  var why = {
    no_preview: 'there is no previewed form yet. Say *preview* first.',
    phone: 'that number needs seven digits. Please type just the seven digits; 868 goes in front for you.',
    no_phone: 'the client\'s number did not reach FactFind360. Nothing went to your client. Please tap Submit to client again.',
    client_not_on_whatsapp_yet: 'that number has not messaged HELP 868 yet, so WhatsApp will not let us start the chat. Send it by email instead, or ask your client to message HELP 868 first.',
    client_not_a_test_chat: 'while testing, the desk only sends to the test number.',
    no_client_email: 'there is no email address for your client. Add it on the desk first.'
  }[r.reason] || 'something went wrong on FactFind360. Please try again in a minute.';
  return '⚠️ Not sent: ' + why;
}

/* ── 3. The client's answer comes back from the approval workflow, and goes to the advisor ──────── */

function deskClientReply_(b, live) {
  var ref = deskClean_(b.caseRef || b[DESK.APPROVAL_FIELD]);
  var m = ref.match(/^(AD-[A-Za-z0-9]+)\.v(\d+)(\.\d+)?$/);
  b.answer = b.answer || b.advisor_client_answer; b.change = b.change || b.advisor_client_change;
  var c = m ? deskLoadCase_(m[1]) : null;
  if (c && c.pendingChanges && c.pendingChanges.length) { b.change = c.pendingChanges.join('\n') + (/^\s*-?\s*$/.test(deskClean_(b.change)) ? '' : '\n' + deskClean_(b.change)); c.pendingChanges = []; }
  if (!c) return { ok: false, reason: 'no_case' };
  if (!live && deskTesters_().indexOf(String(c.advisorContact)) < 0) return { ok: false, reason: 'not_a_test_chat' };
  if (String(b.contactId) !== String(c.clientContact)) return { ok: false, reason: 'not_this_client' };
  var answered = +m[2];
  var approved = /approve/i.test(deskClean_(b.answer)) && !/change/i.test(deskClean_(b.answer));
  var change = String(b.change == null ? '' : b.change).split(/\n/).map(deskClean_).filter(function (x) { return x && x !== '-'; }).join('\n').slice(0, 900);
  var stale = answered !== c.version;
  var text;
  if (stale) {
    try { deskRioText_(c.clientContact, 'That answer was for an earlier version of your needs analysis. The latest version (' + c.version + ') is in this chat; please use its buttons.'); } catch (x) {}
    text = (live ? '' : 'TEST. ') + c.client + ' answered on version ' + answered + ', but you have since made version ' + c.version +
      '. Their answer was: ' + (approved ? 'Approve' : 'Ask for a change' + (change ? ' ("' + change + '")' : '')) + '. Send version ' + c.version + ' for a fresh approval.';
  } else if (approved) {
    /* Kept on every approved fact find (26 Dec 2026, Ricky): case number, client, agent and approval date. */
    c.status = 'approved'; c.approvedAt = Date.now();
    c.approvedOn = Utilities.formatDate(new Date(c.approvedAt), 'America/Port_of_Spain', 'd MMM yyyy, h:mm a');
    c.approvedVersion = c.version;
    text = '✅ ' + (live ? '' : 'TEST. ') + c.client + ' approved the fact find draft (version ' + c.version + ').\nCase ' + c.id + ', approved ' + c.approvedOn + '.\n\nNext: your direct manager checks it. The typed form for DocuSign comes to you once your manager approves. If anything changes now, it needs a fresh approval.';
  } else {
    c.status = 'change asked'; c.change = change;
    /* CHANGE LOOP (26 Dec 2026, Ricky): keep what the client saw, so the next version can say what changed. */
    var keep = {}, pf = (c.data && c.data.fields) || {};
    Object.keys(pf).forEach(function (k) { if (/^(Monthly Income|House 16|Advisors Recommendation(-\d)?|Reasons for Choice(-\d)?)$/.test(k)) keep[k] = pf[k]; });
    c.prevFields = keep; c.lastAsked = change; c.lastAskedVersion = c.version;
    text = '✏️ ' + (live ? '' : 'TEST. ') + c.client + ' asked for changes to version ' + c.version + ':\n' +
      (change ? change.split('\n').filter(String).map(function (x) { return '• ' + x; }).join('\n') : '• No details given') +
      '\n\nSay *edit* to update the answers, then preview and send again. ' + c.client + ' will see each request and what changed, and approves the new version.';
  }
  deskSaveCase_(c);
  deskRioText_(c.advisorContact, text);
  var to = live ? c.advisorEmail : deskProp_('ADVISOR_DESK_TEST_TO') || DESK.TEST_TO;
  if (to) MailApp.sendEmail({ to: to, subject: (live ? '' : 'TEST ') + (stale ? 'Older version answered: fact find for ' : approved ? 'Approved: fact find for ' : 'Change asked: fact find for ') + c.client,
    htmlBody: '<p>' + deskEsc_(text).replace(/\n/g, '<br>') + '</p><p>Insurance Advisor Desk<br>Ricky Rampersad Branch</p>', name: 'Insurance Advisor Desk' });
  /* ORDER (26 Dec 2026, Ricky): client, then direct manager, then DocuSign. The typed form is held until the manager step. */
  if (approved && !stale) { c.docusignHeld = true; deskSaveCase_(c); }
  /* A clear thank-you for the client (26 Dec 2026, Ricky): only after the approval is saved and the agent has it. The workflow then asks the rating. */
  if (approved && !stale) try {
    var first = String(c.client || '').trim().split(/\s+/)[0];
    deskRioText_(c.clientContact, '🎉 *Thank you' + (first ? ', ' + first : '') + '!* Your fact find is approved.\n\n' +
      '🔎 Our branch will now do a final review.\n✍ Then look out for an email from DocuSign to sign digitally.\n📁 Your signed copy completes our audit record.');
  } catch (x) {}
  deskLog_(c.id, answered, 'client reply', c.advisorContact, c.advisorName, c.client, c.clientContact, c.mode, '', '', 'WhatsApp + email',
    stale ? 'old version' : (approved ? 'approved' : 'change asked'), change.slice(0, 200));
  return { ok: true, approved: approved && !stale, stale: stale, same: String(c.clientContact) === String(c.advisorContact) };
}

/* CLIENT RATING (26 Dec 2026, Ricky): "How has the process been so far?" Excellent / Good / Could be better, kept with the case
   and the agent, apart from the HELP 868 star rating. "Could be better" goes to the agent, their direct manager and Ricky.
   While testing, and until Ricky has checked the agent and manager list, it goes to Ricky only. */
function deskClientRating_(b, live) {
  var m = deskClean_(b[DESK.APPROVAL_FIELD]).match(/^(AD-[A-Za-z0-9]+)\.v(\d+)/);
  var c = m ? deskLoadCase_(m[1]) : null;
  if (!c) return { ok: false, reason: 'no_case' };
  if (String(b.contactId) !== String(c.clientContact)) return { ok: false, reason: 'not_this_client' };
  var r = deskClean_(b.rating), rating = /could/i.test(r) ? 'Could be better' : /excellent/i.test(r) ? 'Excellent' : /good/i.test(r) ? 'Good' : '';
  if (!rating) return { ok: false, reason: 'no_rating' };
  c.rating = rating; c.ratedAt = Date.now(); c.ratedVersion = c.version;
  deskSaveCase_(c);
  deskLog_(c.id, c.version, 'client rating', c.advisorContact, c.advisorName, c.client, c.clientContact, c.mode, '', '', '', rating, '');
  if (rating === 'Could be better') {
    var note = '⚠️ ' + (live ? '' : 'TEST. ') + c.client + ' rated the fact find process *Could be better*.\nCase ' + c.id + ', agent ' + (c.advisorName || 'not named') +
      (c.approvedOn ? ', approved ' + c.approvedOn : '') + '.\n\nPlease call ' + c.client + ' to hear what we can do better.';
    var to = [deskProp_('ADVISOR_DESK_RICKY_CONTACT') || DESK.TEST_CONTACTS.split(',')[0]];
    if (live && deskProp_('ADVISOR_DESK_MANAGERS_CHECKED') === 'yes') to.unshift(String(c.advisorContact));
    to.filter(function (x, i, a) { return x && a.indexOf(x) === i; }).forEach(function (x) { try { deskRioText_(x, note); } catch (e) {} });
  }
  return { ok: true, rating: rating };
}

/* CHANGE BY TAPS (26 Dec 2026, Ricky): the client taps the part, sees what the draft shows, taps what they want instead,
   and can add more before sending. Each part is kept on the case; client_reply sends them all to the agent in one notice. */
function deskChange_(b, live, action) {
  var m = deskClean_(b[DESK.APPROVAL_FIELD]).match(/^(AD-[A-Za-z0-9]+)\.v(\d+)/);
  var c = m ? deskLoadCase_(m[1]) : null;
  if (!c) return { ok: false, reason: 'no_case' };
  if (String(b.contactId) !== String(c.clientContact)) return { ok: false, reason: 'not_this_client' };
  var part = deskClean_(b.advisor_change_part), f = (c.data && c.data.fields) || {};
  var recs = [f['Advisors Recommendation'], f['Advisors Recommendation-0'], f['Advisors Recommendation-1']].filter(Boolean).join('; ');
  var now = /income/i.test(part) ? (f['Monthly Income'] || 'not recorded') : /plan|premium|cover/i.test(part) ? (recs || 'no recommendation yet') : '';
  if (action === 'change_part') {
    deskRio_('put', '/contact/id:' + encodeURIComponent(b.contactId), { custom_fields: [{ name: 'advisor_now_shows', value: (now || '-').slice(0, 250) }] });
    return { ok: true };
  }
  var ask = deskClean_(b.advisor_change_ask).slice(0, 300);
  c.pendingChanges = (c.pendingChanges || []).concat([part + (now ? ' (draft shows: ' + now + ')' : '') + ': ' + (ask || 'no details given')]).slice(-8);
  deskSaveCase_(c);
  return { ok: true, count: c.pendingChanges.length };
}

/* MANAGER CHECK (26 Dec 2026, Ricky chose "Use this page"): after the client approves, the agent's direct manager gets a short page,
   the typed form and the agent's workings, and taps Approve or Not approved. Approve sends the held DocuSign copy to the agent.
   Not approved, with a reason, goes back to the agent to edit; the client then sees an updated copy and approves it again.
   While testing, and until Ricky has checked the agent and manager list, the page goes to Ricky's own chat only. */
function deskManagerContact_(c, live) { return live ? '' : (deskProp_('ADVISOR_DESK_RICKY_CONTACT') || DESK.TEST_CONTACTS.split(',')[0]); }
function deskRecs_(c) {
  var f = (c.data && c.data.fields) || {}, per = { month: 1, monthly: 1, annual: 1 / 12, annually: 1 / 12, year: 1 / 12, yearly: 1 / 12, quarterly: 1 / 3, quarter: 1 / 3, 'half-yearly': 1 / 6, 'semi-annual': 1 / 6, 'semi-annually': 1 / 6 };
  return ['Advisors Recommendation', 'Advisors Recommendation-0', 'Advisors Recommendation-1'].map(function (k) { return f[k]; }).filter(Boolean).map(function (r) {
    var parts = String(r).split(/,\s+/), plan = String(parts[0] || '').replace(/\s*\([^)]*\)\s*$/, '');
    var cover = parts[1] ? deskNum_(parts[1]) : null, pm = String(parts.slice(2).join(' ')), am = pm.replace(/,/g, '').match(/\d+(?:\.\d+)?/), amt = am ? +am[0] : null;
    var freq = (pm.match(/(semi-annually|semi-annual|half-yearly|monthly|month|annually|annual|yearly|year|quarterly|quarter)/i) || [])[1];
    var monthly = amt != null ? amt * (per[String(freq || 'monthly').toLowerCase()] || 1) : null;
    var prem = amt == null ? '' : deskMoney_(amt) + (!freq || /month/i.test(freq) ? ' a month' : /quarter/i.test(freq) ? ' a quarter' : /half|semi/i.test(freq) ? ' every six months' : ' a year');
    return { text: [plan, cover != null ? deskMoney_(cover) : parts[1], prem].filter(Boolean).join(', '), cover: cover, monthly: monthly };
  });
}
function deskManagerPage_(b, live) {
  var m = deskClean_(b[DESK.APPROVAL_FIELD]).match(/^(AD-[A-Za-z0-9]+)\.v(\d+)/);
  var c = m ? deskLoadCase_(m[1]) : null;
  if (!c) return { ok: false, reason: 'no_case', here: 'no' };
  if (String(b.contactId) !== String(c.clientContact)) return { ok: false, reason: 'not_this_client', here: 'no' };
  var same = String(c.clientContact) === String(c.advisorContact) ? 'true' : 'false';
  if (c.status !== 'approved' || c.approvedVersion !== c.version) return { ok: false, reason: 'not_approved_yet', here: 'no', same: same };
  var mgr = deskManagerContact_(c, live);
  if (!mgr) { deskLog_(c.id, c.version, 'manager page', c.advisorContact, c.advisorName, c.client, '', c.mode, '', '', '', 'held', 'manager list not checked yet'); return { ok: false, reason: 'manager_not_wired', here: 'no', same: same }; }
  var recs = deskRecs_(c), income = deskBand_(((c.data && c.data.fields) || {})['Monthly Income']);
  var prem = recs.reduce(function (t, r) { return r.monthly != null ? t + r.monthly : t; }, 0), cover = recs.reduce(function (t, r) { return r.cover != null ? t + r.cover : t; }, 0);
  var today = Utilities.formatDate(new Date(), 'America/Port_of_Spain', 'd MMM yyyy'), approvedDay = String(c.approvedOn || '').replace(/,.*$/, '');
  var lines = ['🏛 *ADVISOR DESK · MANAGER CHECK*' + (live ? '' : ' (TEST)'),
    c.client + ' approved their fact find ' + (approvedDay && approvedDay !== today ? 'on ' + approvedDay : 'today') + ' (version ' + c.version + ').',
    '👤 *Agent:* ' + (c.advisorName || 'not named'),
    '📋 *Recommended:* ' + (recs.length ? recs.map(function (r) { return r.text; }).join('; ') : 'none picked')];
  if (income && prem) lines.push('📊 *Premium:* about ' + Math.round(prem / income * 100) + '% of monthly income');
  if (income && cover) lines.push('🛡 *Cover:* about ' + Math.max(1, Math.round(cover / (income * 12))) + ' times yearly income');
  lines.push('📎 The typed form and the agent\'s workings are below.');
  deskRioText_(mgr, lines.join('\n'));
  var sent = deskSendPdfFrom_(mgr, deskFinalData_(c), c, 'manager chat') && deskSendPdfFrom_(mgr, deskAddendumData_(c), c, 'manager chat addendum');
  c.managerContact = mgr; c.managerPageVersion = c.version; c.managerPageAt = Date.now(); deskSaveCase_(c);
  deskProps_().setProperty('deskmgr_' + mgr, c.id + '.v' + c.version);
  deskLog_(c.id, c.version, 'manager page', c.advisorContact, c.advisorName, c.client, mgr, c.mode, '', '', 'WhatsApp', sent ? 'ok' : 'pdf not sent', '');
  return { ok: true, here: String(mgr) === String(b.contactId) ? 'yes' : 'no', same: same, agentHere: String(mgr) === String(c.advisorContact) ? 'yes' : 'no' };
}
function deskManagerDecision_(b, live) {
  var mgr = deskClean_(b.contactId), ref = deskProp_('deskmgr_' + mgr), m = ref.match(/^(AD-[A-Za-z0-9]+)\.v(\d+)$/);
  var c = m ? deskLoadCase_(m[1]) : null;
  if (!c || String(c.managerContact) !== mgr) return { ok: false, reason: 'no_case' };
  if (c.version !== +m[2] || c.status !== 'approved') {
    deskRioText_(mgr, 'That fact find for ' + c.client + ' has changed since this check, so this decision was not used. The latest version comes to you once the client approves it.');
    return { ok: false, reason: 'changed' };
  }
  var approve = /^approve/i.test(deskClean_(b.decision));
  var r = deskClean_(b.reason || b.advisor_manager_reason).slice(0, 300);
  r = { 'Premium too high': 'Premium too high for income', 'Cover too high or low': 'Cover too high or too low' }[r] || r;
  var tag = live ? '' : 'TEST. ', first = String(c.client || '').trim().split(/\s+/)[0];
  var when = Utilities.formatDate(new Date(), 'America/Port_of_Spain', 'd MMM yyyy, h:mm a');
  c.managerDecision = approve ? 'Approved' : 'Not approved'; c.managerDecidedOn = when; c.managerReason = approve ? '' : (r || 'No reason given');
  deskProps_().deleteProperty('deskmgr_' + mgr);
  if (approve) {
    c.status = 'manager approved'; c.docusignHeld = false; deskSaveCase_(c);
    deskRioText_(c.advisorContact, '✅ ' + tag + 'Your direct manager approved ' + c.client + '\'s fact find (version ' + c.version + ').\nCase ' + c.id + '. Client approved ' + (c.approvedOn || '') + '; manager approved ' + when + '.\n\n' +
      '📎 The typed form for DocuSign is below, with no draft marks. Send this one form to ' + first + ' through DocuSign.');
    var ok = deskSendFinal_(c, live);
    deskLog_(c.id, c.version, 'manager decision', c.advisorContact, c.advisorName, c.client, mgr, c.mode, '', '', '', 'approved', ok ? 'docusign copy sent' : 'docusign copy not sent');
    return { ok: true, decision: 'approved' };
  }
  var keep = {}, pf = (c.data && c.data.fields) || {};
  Object.keys(pf).forEach(function (k) { if (/^(Monthly Income|House 16|Advisors Recommendation(-\d)?|Reasons for Choice(-\d)?)$/.test(k)) keep[k] = pf[k]; });
  c.status = 'manager returned'; c.prevFields = keep; c.lastAsked = ''; c.managerAsked = true; c.docusignHeld = false; deskSaveCase_(c);
  deskRioText_(c.advisorContact, '↩️ ' + tag + 'Your direct manager did not approve ' + c.client + '\'s fact find (version ' + c.version + ').\n*Reason:* ' + c.managerReason + '\n\n' +
    'Tap *Edit* to update it, then preview and send again. ' + first + ' sees the updated copy and what changed, approves it, and it comes back to your manager.');
  deskLog_(c.id, c.version, 'manager decision', c.advisorContact, c.advisorName, c.client, mgr, c.mode, '', '', '', 'not approved', c.managerReason);
  return { ok: true, decision: 'not approved', agentHere: String(mgr) === String(c.advisorContact) ? 'yes' : 'no' };
}

/* The advisor taps "Client approved" after a client approves by email. */
function deskAgentApproved_(b, live) {
  var c = deskCurrentCase_(deskClean_(b.contactId));
  if (!c) return { ok: false, reason: 'no_case' };
  c.status = 'approved'; c.approvedAt = Date.now(); c.approvedBy = 'advisor (client approved by email)';
  c.approvedOn = Utilities.formatDate(new Date(c.approvedAt), 'America/Port_of_Spain', 'd MMM yyyy, h:mm a'); c.docusignHeld = true; deskSaveCase_(c);
  deskLog_(c.id, c.version, 'advisor marked approved', c.advisorContact, c.advisorName, c.client, '', c.mode, '', '', '', 'approved', 'by email');
  return { ok: true, caseId: c.id, version: c.version };
}

/* ── the desk's answers onto the Guardian form, worked out here (no AI key needed) ──────────────── */

var DESK_ANNUITY = { M65: 6.664, F65: 6.033, M68: 7.052, F68: 6.259 };   // Guardian single life, Sept 2024, 10 yrs guaranteed, per $1,000 a month
var DESK_FINAL_EXPENSES = 75000;

function deskParse_(s) {                         // "Key: value | Key: value" into { key: value }
  var o = {};
  String(s || '').split(/\s*\|\s*/).forEach(function (part) {
    var m = part.match(/^\s*([^:]+?)\s*:\s*(.*)$/); if (m) o[m[1].toLowerCase()] = m[2].trim();
  });
  return o;
}
function deskNum_(t) {                           // "$50k" 50000, "$1.99M" 1990000, "8,000" 8000
  var m = String(t).replace(/,/g, '').match(/\$?\s*(\d+(?:\.\d+)?)\s*([kKmM])?/); if (!m) return null;
  return +m[1] * (/k/i.test(m[2] || '') ? 1e3 : /m/i.test(m[2] || '') ? 1e6 : 1);
}
function deskRange_(t, v) {                     // the range as tapped, e.g. "$15,000 to $24,999"; else the single figure
  var r = deskClean_(t).replace(/\(?\bband\b\)?/gi, '').replace(/\s+/g, ' ').trim();
  return /\$|\d/.test(r) && /\bto\b|under|or more|over|less than/i.test(r) ? r : (v != null ? deskMoney_(v) : '');
}
function deskBand_(t) {                          // a band's working value: middle, half of "under", floor of "or more"
  t = String(t || ''); if (!t || /^(none|no|-|not asked|not sure)/i.test(t)) return /^none/i.test(t) ? 0 : null;
  var nums = (t.replace(/,/g, '').match(/\$?\s*\d+(?:\.\d+)?\s*[kKmM]?/g) || []).map(deskNum_).filter(function (x) { return x != null; });
  if (!nums.length) return null;
  if (/under|below|less than/i.test(t)) return Math.round(nums[0] / 2);
  if (nums.length >= 2) { var mid = (nums[0] + nums[1] + 1) / 2; var step = mid >= 100000 ? 5000 : mid >= 10000 ? 500 : 50; return Math.round(mid / step) * step; }
  return nums[0];
}
function deskMoney_(x) { return x == null ? '' : '$' + Math.round(x).toLocaleString('en-US'); }
function deskSaveFor_(fund, years, rate) {       // monthly saving at the start of each month to reach fund
  var r = rate / 12, n = Math.max(1, Math.round(years * 12));
  return fund * r / (Math.pow(1 + r, n) - 1) / (1 + r);
}

/* AGENT NUMBER (26 Dec 2026): the form's Agent # box. Taken from what the desk was sent, else from the FactFind360 agent
   list (codes and names only, copied from ffproject.html AGENT_ROSTER). Blank and listed as missing when neither has it. */
var DESK_AGENTS = {
  'ricky rampersad': { code: 'A00427', mgr: 'ricky' },
  'narissa mohammed': { code: 'A01066', mgr: 'ricky' },
  'kerwyn ramroach': { code: 'A01363', mgr: 'kerwyn' },
  'premchand dookran': { code: 'A03522', mgr: 'ricky' },
  'akaash kalladeen': { code: 'A06869', mgr: 'akaash' },
  'joy barbara sammah': { code: 'A07347', mgr: 'ricky' },
  'faizal mohammed': { code: 'A07350', mgr: 'ricky' },
  'meera persad khan': { code: 'A08413', mgr: 'ricky' },
  'petra chadee': { code: 'A09088', mgr: 'ricky' },
  'gary sookdeo': { code: 'A09281', mgr: 'gary' },
  'randolph gonzales': { code: 'A09311', mgr: 'ricky' },
  'neil ramnanan': { code: 'A10024', mgr: 'ricky' },
  'dhalina heeraman': { code: 'A10338', mgr: 'kerwyn' },
  'varun seegolam': { code: 'A10428', mgr: 'ricky' },
  'anthony simmons': { code: 'A10934', mgr: 'kerwyn' },
  'darryl manick': { code: 'A11238', mgr: 'akaash' },
  'tricia baksh': { code: 'A11801', mgr: 'gary' },
  'malcolm sooknanan': { code: 'A12001', mgr: 'akaash' },
  'chris badaloo': { code: 'A12173', mgr: 'gary' },
  'fawwaz mohamed': { code: 'A12397', mgr: 'akaash' },
  'stephanie rajkumar': { code: 'A12408', mgr: 'akaash' },
  'john boodhoo': { code: 'A12530', mgr: 'gary' },
  'jamil khan': { code: 'A12663', mgr: 'ricky' },
  'crystal fraser': { code: 'A13063', mgr: 'kerwyn' },
  'alyssa joseph': { code: 'A13088', mgr: 'gary' },
  'naila samuel': { code: 'A13617', mgr: 'gary' },
  'daniel bhagwandas': { code: 'A13682', mgr: 'akaash' },
  'felicia rampersad': { code: 'A13710', mgr: 'ricky' },
  'rajiv soodoo': { code: 'A14158', mgr: 'akaash' }
};
var DESK_MANAGERS = { ricky: 'Ricky Rampersad', akaash: 'Akaash Kalladeen', kerwyn: 'Kerwyn Ramroach (left the branch, Sept 2026)', gary: 'Gary Sookdeo' };
function deskAgentCode_(b) {
  var given = deskClean_(b.advisorCode);
  if (/^[A-Z]\d{4,6}$/i.test(given)) return given.toUpperCase();
  var name = deskClean_(b.advisorName).toLowerCase().replace(/\s+/g, ' ').trim();
  return (DESK_AGENTS[name] || {}).code || '';
}
/* The agent's direct manager, from the same list, for the copy on the advisor's email. */
function deskManager_(advisorName) {
  var a = DESK_AGENTS[deskClean_(advisorName).toLowerCase().replace(/\s+/g, ' ').trim()];
  if (!a) return 'not found (agent not in the FactFind360 agent list)';
  if (!DESK_MANAGERS[a.mgr]) return 'not found (manager "' + a.mgr + '" not on file)';
  return DESK_MANAGERS[a.mgr];
}

function deskFormValues_(b) {
  var you = deskParse_(b.advisor_ff_you), money = deskParse_(b.advisor_ff_money);
  var quick = !/full/i.test(String(b.advisor_ff_mode || ''));
  var ex = {}, exRaw = String(b.advisor_ff_extras || '');
  if (!/not asked/i.test(exRaw)) {
    ex = deskParse_(exRaw);
    var ret = exRaw.match(/Retire at\s*(\d+)\s*on\s*(\d+)\s*%/i); if (ret) { ex.retage = +ret[1]; ex.retpct = +ret[2]; }
    var home = exRaw.match(/Home:\s*(.+?),\s*value\s*([^|]+)/i); if (home) { ex.home = home[1].trim(); ex.homev = home[2].trim(); }
  }
  /* NIS, work pension and retirement savings (Quick review asks them too, from 26 Dec; amounts when given) */
  var nisAmt = deskBand_(b.advisor_ff_nis_amt), penAmt = deskBand_(b.advisor_ff_pension_amt), savAmt = deskBand_(b.advisor_ff_ret_savings);

  var client = deskClean_(b.advisor_client_name);
  var income = deskBand_(you.income), expenses = deskBand_(money.expenses), budget = deskBand_(money.budget);
  var mort = deskBand_(money.mortgage) || 0, loans = deskBand_(money['other loans']) || 0;
  var insured = /^yes/i.test(money['loans insured'] || '');
  var ageMid = (function (t) { var n = String(t || '').match(/\d+/g); return n ? (n.length > 1 ? Math.round((+n[0] + +n[1]) / 2) : +n[0]) : null; })(you.age);
  var male = !/^f/i.test(you.sex || 'M');
  var partner = String(b.advisor_ff_partner || ''), kids = String(b.advisor_ff_children || '');
  var dependants = !/^\s*(none|-|no)?\s*$/i.test(partner) || !/^\s*(none|-|no)?\s*$/i.test(kids);
  var f = {}, checks = [], missing = [], notes = [];

  /* page 1 */
  var agentCode = deskAgentCode_(b);
  f['Textfield'] = client; f['Textfield-0'] = deskClean_(b.advisorName); f['Textfield-1'] = agentCode;
  if (!agentCode) missing.push('Agent number (advisor not found in the FactFind360 agent list)');
  /* page 2 */
  f['Full Name'] = client; f['Email Address'] = deskClean_(b.advisor_client_email);
  if (income != null) f['Monthly Income'] = deskRange_(you.income, income);
  f['Current Occupation'] = [you['job type'], (you.employment || '').toLowerCase()].filter(String).join(', ');
  var ms = String(you.marital || '');
  checks.push(/married/i.test(ms) ? 'CheckBox3' : /divorc/i.test(ms) ? 'CheckBox4' : /widow/i.test(ms) ? 'CheckBox6' : /separat/i.test(ms) ? 'CheckBox7' : 'CheckBox2');
  var emp = String(you.employment || '');
  checks.push(/part/i.test(emp) ? 'CheckBox9' : /self/i.test(emp) ? 'CheckBox10' : /full|employed/i.test(emp) ? 'CheckBox8' : 'CheckBox11');
  var pols = [b.advisor_ff_policies, b.advisor_ff_pol2, b.advisor_ff_pol3, b.advisor_ff_pol4].map(deskClean_).filter(function (p) { return p && p !== '-'; });
  var activeCover = 0;
  if (!pols.length || /^none/i.test(pols[0])) { f['Company'] = 'None'; f['Type of Plan'] = 'No existing insurance or pension'; }
  else pols.slice(0, 5).forEach(function (p, i) {
    var o = deskParse_(p), sfx = i ? '-' + (i - 1) : '';
    f['Company' + sfx] = o.company || o.insurer || 'See notes';
    f['Type of Plan' + sfx] = o.plan || o.type || p.slice(0, 45);
    var sa = deskBand_(o.cover || o['sum assured'] || ''); if (sa) { f['Sum Assured' + sfx] = deskMoney_(sa); if (!/health|medical|pension/i.test(p)) activeCover += sa; }
    if (o.premium) f['Premium' + sfx] = o.premium;
    if (o.mode) f['Mode' + sfx] = o.mode;
  });
  /* page 3 */
  if (income != null) f['house 15'] = deskRange_(you.income, income);
  if (expenses != null) f['House 16'] = deskRange_(money.expenses, expenses);
  if (income != null && expenses != null) {
    if (deskClean_(you.income) && deskClean_(you.income) === deskClean_(money.expenses)) notes.push('Surplus left blank on the form: income and expenses were tapped in the same range (' + deskClean_(you.income) + ').');
    else f['House 17'] = 'About ' + deskMoney_(income - expenses) + (income >= expenses ? ' surplus' : ' shortfall');
  }
  if (budget != null) f['House 19'] = deskMoney_(budget * 12) + ' (' + deskMoney_(budget) + ' a month)';
  if (mort) f['House 8'] = deskRange_(money.mortgage, mort);
  if (loans) f['House 9'] = deskRange_(money['other loans'], loans);
  if (mort || loans) f['House 12'] = deskMoney_(mort + loans) + (insured ? ' (all insured at death)' : '');
  if (!quick) {
    var hv = deskBand_(ex.homev), cash = deskBand_(ex.cash), inv = deskBand_(ex.invest);
    if (hv) f['House 1'] = deskRange_(ex.homev, hv); if (cash != null) f['House 4'] = deskRange_(ex.cash, cash); if (inv) f['House 6'] = deskRange_(ex.invest, inv);
    checks.push('CheckBox76');
    checks.push(/^none/i.test(ex.plans || 'None') ? 'CheckBox70' : 'CheckBox71');
  } else missing.push('Assets (home, cash, investments)');

  /* page 4: life */
  var years = dependants ? 15 : 0;
  var debtNeed = insured ? 0 : mort + loans;
  var incomeNeed = dependants && expenses ? expenses * 12 * years : 0;
  var need = debtNeed + incomeNeed + DESK_FINAL_EXPENSES;
  var gap = Math.max(0, need - activeCover), insNeed = Math.ceil(gap / 50000) * 50000;
  f['Text50'] = deskMoney_(debtNeed) + (insured ? ' (loans insured at death)' : '');
  f['Text51'] = deskMoney_(incomeNeed) + (dependants ? ' (' + years + ' years of expenses)' : ' (no dependants)');
  f['Text52'] = dependants ? 'Advisor to confirm' : '$0';
  f['Text53'] = '$0'; f['Text54'] = deskMoney_(DESK_FINAL_EXPENSES) + ' final expenses';
  f['Text56'] = deskMoney_(need); f['Text57'] = deskMoney_(activeCover); f['Text58'] = '$0 (not deducted)';
  f['Text109'] = deskMoney_(insNeed) + ' (rounded up)';
  if (dependants) missing.push('Education costs and years of support');

  /* page 4: retirement, income first */
  var retAge = ex.retage || 65, pct = (ex.retpct || 70) / 100;
  var yrs = ageMid != null ? Math.max(1, retAge - ageMid) : null;
  var rate = DESK_ANNUITY[(male ? 'M' : 'F') + (retAge >= 68 ? 68 : 65)];
  var retLines = [];
  if (income != null && yrs) {
    var factor = Math.pow(1.03, yrs), today = income * pct, atRet = today * factor;
    var less = (nisAmt || 0) + (penAmt || 0), gapInc = Math.max(0, atRet - less);
    var fund = gapInc / rate * 1000, fundGap = Math.max(0, fund - (savAmt || 0));
    var s5 = deskSaveFor_(fundGap, yrs, 0.05), s3 = deskSaveFor_(fundGap, yrs, 0.03);
    f['Text110'] = deskMoney_(income) + ' a month';
    f['Text111'] = Math.round(pct * 100) + '% = ' + deskMoney_(today) + ' a month' + (ex.retpct ? '' : ' (standard)');
    f['Text112'] = yrs + ' (age ' + ageMid + ' to ' + retAge + ')';
    f['Text113'] = factor.toFixed(3) + ' (3% a year for ' + yrs + ' years)';
    f['Text61'] = deskMoney_(atRet) + ' a month needed at ' + retAge;
    f['Text62'] = 'Saving 5% a year (3% also shown)';
    f['Text63'] = deskMoney_(fund) + ' (annuity $' + rate + ' per $1,000)';
    var lessTxt = [];
    if (nisAmt) lessTxt.push('NIS ' + deskMoney_(nisAmt) + '/m'); if (penAmt) lessTxt.push('pension ' + deskMoney_(penAmt) + '/m');
    if (savAmt) lessTxt.push('savings ' + deskMoney_(savAmt));
    var unsure = [['NIS', b.advisor_ff_nis_amt, ex.nis], ['work pension', b.advisor_ff_pension_amt, ex.pension], ['savings', b.advisor_ff_ret_savings, null]]
      .filter(function (x) { return /not sure/i.test(String(x[1] || '')) || (!x[1] && /not sure/i.test(String(x[2] || ''))); }).map(function (x) { return x[0]; });
    f['Text64'] = (lessTxt.length ? lessTxt.join(', ') : (unsure.length ? 'Nothing taken off' : 'None recorded')) + (unsure.length ? '; not sure: ' + unsure.join(', ') : '');
    f['Text65'] = deskMoney_(fundGap) + ': save ' + deskMoney_(s5) + ' a month at 5%';
    retLines.push('Retirement: ' + Math.round(pct * 100) + '% of ' + deskMoney_(income) + ' = ' + deskMoney_(today) + ' a month x ' + factor.toFixed(3) +
      ' (3% inflation, ' + yrs + ' years) = ' + deskMoney_(atRet) + ' a month at ' + retAge + '.' +
      (less ? ' Less NIS and pension of ' + deskMoney_(less) + ' a month.' : '') +
      ' Fund needed ' + deskMoney_(fund) + ' (Guardian single-life annuity, Sept 2024, ' + (male ? 'male' : 'female') + ' ' + (retAge >= 68 ? 68 : 65) + ', 10 years guaranteed).' +
      (savAmt ? ' Less savings of ' + deskMoney_(savAmt) + '.' : '') +
      ' Saving ' + deskMoney_(s5) + ' a month at 5% growth or ' + deskMoney_(s3) + ' at 3%. Illustration only, not a guaranteed pension.');
    if (unsure.length) retLines.push('Not sure about ' + unsure.join(' and ') + ', so nothing was taken off for ' + (unsure.length > 1 ? 'them' : 'it') + '.');
    if (retAge !== 65 && retAge !== 68) retLines.push('Annuity rate for age ' + (retAge >= 68 ? 68 : 65) + ' used; advisor to confirm the rate at ' + retAge + '.');
    if (!ex.retage) missing.push('Retirement age and income wanted (65 and 70% used)');
    if (nisAmt == null && penAmt == null) missing.push('NIS and work pension amounts');
  } else missing.push('Income and age band for the retirement figures');

  /* page 4: future needs, in the client's priority order */
  var pri = String(money.priorities || '').split(/\s*,\s*/).filter(String);
  var rows = [];
  pri.forEach(function (p) {
    if (/family|home|protect/i.test(p)) rows.push(['Life cover', 'Family and debts at death', deskMoney_(insNeed), 'Now']);
    else if (/retire/i.test(p) && fund) rows.push(['Retirement income', Math.round(pct * 100) + '% of income from ' + retAge + ', 3% inflation', deskMoney_(fundGap), yrs + ' years']);
    else if (/illness|critical/i.test(p) && income) rows.push(['Serious illness', '10 years of income if diagnosed', deskMoney_(income * 120), 'Now']);
    else if (/educat/i.test(p)) rows.push(['Education', 'Children\'s education', 'Advisor to confirm', 'Before university']);
    else if (/health/i.test(p)) rows.push(['Health costs', 'Medical plan to compare', 'To compare', 'Now']);
    else if (/accident|income/i.test(p) && income) rows.push(['Loss of income', 'Income if an accident stops work', deskMoney_(income) + ' a month', 'Now']);
    else if (/sav/i.test(p)) rows.push(['Savings', 'Regular saving', 'Advisor to confirm', 'Ongoing']);
  });
  if (/under 3/i.test(money['emergency fund'] || '') && expenses) rows.push(['Emergency fund', '3 months of expenses', deskMoney_(expenses * 3), '12 months']);
  rows.slice(0, 6).forEach(function (r, i) { var s = i ? '-' + (i - 1) : ''; f['Need' + s] = r[0]; f['Description' + s] = r[1]; f['Value' + s] = r[2]; f['Timeframe' + s] = r[3]; });
  if (/^yes/i.test(ex.medical || '')) f['Medical Condition'] = 'Yes: advisor records details in person';
  else if (quick) missing.push('Medical history (not asked on WhatsApp; record it in person)');

  /* page 5: recommendations exactly as the advisor picked them */
  var recNo = 0;
  [b.advisor_rec1, b.advisor_rec2, b.advisor_rec3].forEach(function (r) {
    r = deskClean_(r); if (!r || r === '-') return;
    var o = deskParse_(r), s = recNo ? '-' + (recNo - 1) : '';
    var plan = [o.plan, o.cover, o.premium].filter(String).join(', ');
    f[recNo ? 'Priority-' + (recNo - 1) : 'Priority'] = String(recNo + 1);
    f[recNo ? 'Need-5-' + (recNo - 1) : 'Need-5'] = (o.need || '') + (o['for'] ? ' (' + o['for'].toLowerCase() + ')' : '');
    f['Advisors Recommendation' + s] = plan; f['Options Selected' + s] = plan; f['Reasons for Choice' + s] = o.reason || '';
    if (/critical|illness/i.test(o.need || '') && !/rejuvenator|critical/i.test(o.plan || '')) notes.push('Check before submitting: recommendation ' + (recNo + 1) + ' is for a ' + o.need.toLowerCase() + ' need, but the plan chosen is ' + o.plan + '.');
    recNo++;
  });
  if (deskClean_(b.advisor_rec4) && deskClean_(b.advisor_rec4) !== '-') notes.push('Recommendation 4: ' + deskClean_(b.advisor_rec4) + ' (the form has room for 3).');
  checks.push(/^yes/i.test(money.replacing || '') ? 'CheckBox40' : 'CheckBox41');
  checks.push('Iwe wish to disclose all information requested in');

  missing = ['Date of birth', 'ID number (the client enters it at DocuSign, never in WhatsApp)', 'Address', 'Beneficiaries'].concat(missing);
  var who = [you.household, you.age ? 'age band ' + you.age : '', (you.sex || '').toLowerCase(), you.tobacco ? (/^no/i.test(you.tobacco) ? 'non-smoker' : 'smoker') : '', (you['job type'] || '').toLowerCase()].filter(String).join(', ');
  var lines = [
    'Draft from the Insurance Advisor Desk, from the advisor\'s tapped answers on ' + Utilities.formatDate(new Date(), DESK.TZ, 'd MMM yyyy') + ' (' + (quick ? 'quick review' : 'full fact find') + '). Ranges are as tapped; single figures (needs, surplus, retirement) use the middle of each range, for the advisor to confirm.',
    who + '. Income about ' + deskMoney_(income) + ' a month; expenses about ' + deskMoney_(expenses) + (budget ? '; budget ' + deskMoney_(budget) + ' a month' : '') + '.',
    'Life: ' + (insured && (mort || loans) ? 'loans of about ' + deskMoney_(mort + loans) + ' are insured at death' : 'debts of ' + deskMoney_(mort + loans)) + (dependants ? ', ' + years + ' years of expenses for dependants' : ' and there are no dependants') +
      ', plus final expenses: need ' + deskMoney_(need) + ', less cover of ' + deskMoney_(activeCover) + ', rounded to ' + deskMoney_(insNeed) + '.'
  ].concat(retLines, notes, ['Premiums are as quoted by the advisor from Guardian and are subject to underwriting.']);
  /* The Notes box on page 5 stays empty on every copy a client can receive: the workings go in the advisor-only addendum. */
  var addendum = ['# Client: ' + (client || 'not named'), 'Agent: ' + deskClean_(b.advisorName) + (agentCode ? ' (' + agentCode + ')' : ''), '',
    '# How the figures were worked out'].concat(lines, ['', '# Still to collect before signing'], missing.map(function (x) { return '- ' + x; }));
  var summary = [
    client + ': ' + who + '.',
    'Income ' + deskMoney_(income) + ' a month, expenses ' + deskMoney_(expenses) + '.',
    'Life insurance need: ' + deskMoney_(insNeed) + '.',
    fund ? 'Retirement at ' + retAge + ': fund ' + deskMoney_(fundGap) + ', saving ' + deskMoney_(s5) + ' a month at 5%.' : '',
    recNo ? 'Recommended: ' + [f['Advisors Recommendation'], f['Advisors Recommendation-0'], f['Advisors Recommendation-1']].filter(Boolean).join('; ') + '.' : 'No recommendation picked yet.'
  ].concat(notes).filter(String).join('\n');
  return { fields: f, checks: checks, missing: missing, summary: summary, addendum: addendum };
}

/* ── the PDF through the one-time address ───────────────────────────────────────────────────────── */

function deskToken_(c, via, data) {
  var token = (Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  var secs = Math.max(30, Math.min(3600, +deskProp_('ADVISOR_DESK_PDF_SECONDS') || DESK.PDF_SECONDS));
  var left = via.indexOf('chat') > -1 ? Math.max(1, Math.min(5, +deskProp_('ADVISOR_DESK_PDF_PICKUPS') || DESK.PDF_PICKUPS)) : 1;
  CacheService.getScriptCache().put('deskpdf_' + token, JSON.stringify({
    caseId: c.id, version: c.version, via: via, left: left, until: Date.now() + secs * 1000, data: data || c.data
  }), secs);
  return token;
}
function deskPdfUrl_(token, c, data) { return (deskProp_('ADVISOR_DESK_PDF_BASE') || DESK.PDF_BASE) + token + '/' + encodeURIComponent((data || c.data).name); }

function deskPdfBlob_(c, via) { return deskPdfBlobFrom_(c.data, c, via); }
function deskPdfBlobFrom_(data, c, via) {
  var res = UrlFetchApp.fetch(deskPdfUrl_(deskToken_(c, via, data), c, data), { muteHttpExceptions: true, followRedirects: true });
  var type = String(res.getHeaders()['Content-Type'] || res.getHeaders()['content-type'] || '');
  if (res.getResponseCode() !== 200 || type.indexOf('pdf') < 0) throw new Error('The form could not be filled (' + res.getResponseCode() + ').');
  return res.getBlob().setName(data.tag + data.name);
}

function deskSendPdf_(contactId, c, via) { return deskSendPdfFrom_(contactId, c.data, c, via); }
function deskSendPdfFrom_(contactId, data, c, via) {
  /* WhatsApp checks the address before it collects the file and gives up on a slow answer, so the site first
     makes a ready copy (POST to the same one-time address); WhatsApp's requests are then answered at once. */
  var url = deskPdfUrl_(deskToken_(c, via, data), c, data);
  var ready = UrlFetchApp.fetch(url, { method: 'post', muteHttpExceptions: true });
  if (ready.getResponseCode() !== 200) Logger.log('desk-pdf ready copy: %s', ready.getResponseCode());
  for (var i = 0; i < 2; i++) {
    var r = deskRio_('post', '/contact/id:' + encodeURIComponent(contactId) + '/message',
      { message: { type: 'attachment', attachment: { type: 'file', url: url } } });
    if (r && (r.messageId || r.id)) return true;
    Utilities.sleep(3000);
  }
  return false;
}

function deskAddendumData_(c) {
  return { addendum: c.addendum || ['No notes for this case.'], tag: c.data.tag, name: c.data.name.replace(/^Fact-Find-draft-/, 'Advisor-addendum-') };
}
/* The copy for DocuSign: the same answers, no draft marks. Made only after the client approves. */
function deskFinalData_(c) {
  return { fields: c.data.fields, checks: c.data.checks, tag: c.data.tag, final: true, name: c.data.name.replace(/^Fact-Find-draft-/, 'Fact-Find-for-DocuSign-') };
}
function deskSendFinal_(c, live) {
  var fin = deskFinalData_(c), to = live ? c.advisorEmail : deskProp_('ADVISOR_DESK_TEST_TO') || DESK.TEST_TO, ok = false;
  try {
    var pdf = deskPdfBlobFrom_(fin, c, 'advisor email final');
    if (to) MailApp.sendEmail({ to: to, subject: (live ? '' : 'TEST ') + 'Approved: fact find for DocuSign, ' + c.client,
      htmlBody: '<p>' + deskEsc_(c.client) + ' approved version ' + c.version + ', and your direct manager approved it. The typed Guardian fact find for DocuSign is attached, with no draft marks.</p>' +
        '<p>Send this one form to ' + deskEsc_(c.client) + ' through DocuSign. If anything changes now, it needs a fresh approval.</p><p>Insurance Advisor Desk<br>Ricky Rampersad Branch</p>',
      attachments: [pdf], name: 'Insurance Advisor Desk' });
    ok = deskSendPdfFrom_(c.advisorContact, fin, c, 'advisor chat final');
  } catch (err) { Logger.log('final copy: %s', err); }
  return ok;
}

function deskFileName_(client, version) {
  return 'Fact-Find-draft-' + String(client).replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) + '-v' + version + '.pdf';
}

/* ── cases: one per advisor and client; every new preview is the next version ───────────────────── */

function deskCase_(advisor, client) {
  var cur = deskCurrentCase_(advisor);
  if (cur && String(cur.client).toLowerCase() === String(client).toLowerCase()) { cur.version = (cur.version || 1) + 1; cur.client = client; return cur; }
  return { id: 'AD-' + Utilities.getUuid().replace(/-/g, '').slice(0, 10), version: 1, advisorContact: advisor, client: client, created: Date.now() };
}
function deskCurrentCase_(advisor) { var id = deskProp_('deskcur_' + advisor); return id ? deskLoadCase_(id) : null; }
function deskLoadCase_(id) { try { return JSON.parse(deskProps_().getProperty('deskcase_' + id) || 'null'); } catch (e) { return null; } }
function deskSaveCase_(c) {
  var p = deskProps_();
  var s = JSON.stringify(c);
  if (s.length > 8500) { var lite = JSON.parse(s); lite.summary = String(lite.summary || '').slice(0, 800); s = JSON.stringify(lite); }
  p.setProperty('deskcase_' + c.id, s);
  p.setProperty('deskcur_' + c.advisorContact, c.id);
  var keys = p.getKeys().filter(function (k) { return k.indexOf('deskcase_') === 0; });
  if (keys.length > 40) {                                        // keep the newest 40 cases; the log keeps the rest
    keys.map(function (k) { var o = {}; try { o = JSON.parse(p.getProperty(k)); } catch (e) {} return { k: k, t: o.created || 0 }; })
      .sort(function (a, b) { return a.t - b.t; }).slice(0, keys.length - 40).forEach(function (x) { p.deleteProperty(x.k); });
  }
}

/* ── respond.io ─────────────────────────────────────────────────────────────────────────────────── */

function deskRioToken_() { return deskProp_('RESPONDIO_TOKEN') || deskProp_('HELP868_RIO_TOKEN'); }
function deskRio_(method, path, body) {
  var token = deskRioToken_();
  if (!token) throw new Error('No respond.io token (HELP868_RIO_TOKEN).');
  var opt = { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + token } };
  if (body) { opt.contentType = 'application/json'; opt.payload = JSON.stringify(body); }
  var res = UrlFetchApp.fetch(DESK.RIO + path, opt);
  var code = res.getResponseCode();
  if (code >= 300) { Logger.log('respond.io %s %s: %s %s', method, path.replace(/phone:[^/]+/, 'phone:…'), code, res.getContentText().slice(0, 200)); return null; }
  try { return JSON.parse(res.getContentText() || '{}'); } catch (e) { return {}; }
}
function deskRioText_(contactId, text) {
  return deskRio_('post', '/contact/id:' + encodeURIComponent(contactId) + '/message', { message: { type: 'text', text: String(text).slice(0, 4000) } });
}

/* 7 digits get 868 in front; the number always goes out as +1868 and 7 digits. */
function deskPhone_(v) {
  var d = String(v || '').replace(/\D+/g, '');
  if (d.length === 7) d = '1868' + d;
  else if (d.length === 10 && d.indexOf('868') === 0) d = '1' + d;
  return /^1868\d{7}$/.test(d) ? '+' + d : '';
}

/* ── the emails (plain, as the branch writes) ───────────────────────────────────────────────────── */

function deskAdvisorEmail_(c, live) {
  return [
    live ? '' : '<p><b>TEST. Not a real client. Nothing has been sent to anyone else.</b></p>',
    '<p>Here is the fact find draft for ' + deskEsc_(c.client) + ' (version ' + c.version + '), filled on the Guardian form and attached as a PDF.</p>',
    '<p>' + deskEsc_(c.summary).replace(/\n/g, '<br>') + '</p>',
    c.missing && c.missing.length ? '<p>Still to fill in: ' + deskEsc_(c.missing.join(', ')) + '.</p>' : '',
    '<p>It has not gone to your client yet. On the desk, tap Submit to client and choose WhatsApp or email. Once your client approves, your direct manager checks it, and then the typed form for DocuSign comes to you.</p>',
    '<p>Insurance Advisor Desk<br>Ricky Rampersad Branch, Guardian Life of the Caribbean</p>'
  ].join('');
}

/* CLIENT SUMMARY (26 Dec 2026, Ricky): a short read in the client's chat and email, from the same answers as the form.
   No workings, no empty recommendation lines. Wording for real clients still needs Ricky's okay. */
/* What changed since the version the client asked to change: each request, then each line that moved, then anything kept. */
function deskChangedText_(c, note) {
  /* After a manager's "Not approved" the client sees only what changed: nothing about the manager (26 Dec 2026). */
  if (!c.prevFields || (!c.lastAsked && !c.managerAsked)) return '';
  var nf = c.data.fields || {}, out = c.lastAsked ? ['✏️ *You asked for*'].concat(String(c.lastAsked).split('\n').filter(String).map(function (x) { return '• ' + x; })) : [];
  var label = { 'Monthly Income': 'Monthly income', 'House 16': 'Monthly expenses' }, moved = [];
  Object.keys(c.prevFields).forEach(function (k) {
    var was = c.prevFields[k] || '-', now = nf[k] || '-';
    var norm = function (x) { return String(x).replace(/\s+/g, ' ').trim().toLowerCase(); };
    if (was !== now && norm(was).indexOf(norm(now)) < 0 && norm(now).indexOf(norm(was)) < 0) moved.push('• ' + (label[k] || (/Reasons/.test(k) ? 'Reason' : 'Recommendation')) + ': was ' + was + ', now *' + now + '*');
  });
  if (out.length) out.push('');
  out.push('🔄 *What changed*');
  out = out.concat(moved.length ? moved : ['• Nothing on the form changed.']);
  if (note && !/^(-|none|no)$/i.test(note)) out.push('', '💬 *From your agent*', note.slice(0, 400));
  else if (!moved.length) out.push('', '💬 Your agent will explain why nothing changed.');
  return out.join('\n').slice(0, 1200);
}

function deskClientSummary_(b) {
  var you = deskParse_(b.advisor_ff_you), money = deskParse_(b.advisor_ff_money);
  var told = [
    [you.household, you.age ? 'age ' + you.age : '', /^no/i.test(you.tobacco || '') ? 'non-smoker' : (you.tobacco ? 'smoker' : '')].filter(String).join(', '),
    you.income ? 'Monthly income: ' + deskRange_(you.income) : '',
    money['loans insured'] ? 'Loans insured: ' + money['loans insured'] : '',
    money.budget ? 'Budget: ' + deskRange_(money.budget) + ' a month' : ''
  ].filter(String);
  var out = told.length ? ['👤 *What you told us*'].concat(told) : [];
  [b.advisor_rec1, b.advisor_rec2, b.advisor_rec3].forEach(function (r) {
    r = deskClean_(r); if (!r || r === '-') return;
    var o = deskParse_(r), need = o.need || 'Recommendation';
    var icon = /critical|illness/i.test(need) ? '❤️' : /accident|disab|income protect/i.test(need) ? '🩹' : /retire|pension|saving/i.test(need) ? '🏦' : /health|medical/i.test(need) ? '🏥' : '🛡️';
    var prem = deskClean_(o.premium).replace(/\bMonthly\b/i, 'a month').replace(/\bAnnual(ly)?\b/i, 'a year');
    out.push('', icon + ' *' + need + '*');
    if (o.plan) out.push('📋 Plan: *' + o.plan.replace(/\s*\((critical illness|life|personal accident)\)\s*$/i, '') + '*');
    if (o.cover) out.push('🛡️ Cover: *' + o.cover + '*');
    if (prem) out.push('💰 Premium: *' + prem + '*');
    if (o.reason) out.push('💬 Why your agent recommends it: ' + o.reason);
  });
  if (out.length) out.push('', 'Premiums are to be confirmed by Guardian, and all cover is subject to underwriting.');
  return out.join('\n').slice(0, 1500);
}

function deskClientEmail_(c, live) {
  var first = String(c.client || '').trim().split(/\s+/)[0] || 'there';
  var agent = c.advisorName || 'your agent';
  return [
    live ? '' : '<p><b>TEST. This would go to the client. It came to the test address instead.</b></p>',
    '<p>Hi ' + deskEsc_(first) + ',</p>',
    '<p>Your agent, ' + deskEsc_(agent) + ', would like you to look at your needs analysis. Here is a short summary; the attached Guardian fact find is the full record.</p>',
    c.clientSummary ? '<p>' + deskEsc_(c.clientSummary).replace(/\*([^*]+)\*/g, '<b>$1</b>').replace(/\n/g, '<br>') + '</p>' : '',
    '<p>Please reply to approve it, or tell ' + deskEsc_(agent) + ' what to change. Once you approve, your forms will be prepared for you to sign by DocuSign.</p>',
    '<p>Ricky Rampersad Branch<br>Guardian Life of the Caribbean</p>'
  ].join('');
}

/* ── small parts ────────────────────────────────────────────────────────────────────────────────── */

function deskLive_() { return deskProp_('ADVISOR_DESK_LIVE').toLowerCase() === 'yes'; }
function deskTesters_() { return (deskProp_('ADVISOR_DESK_TEST_CONTACTS') || DESK.TEST_CONTACTS).split(/[\s,]+/).filter(String); }
function deskFolder_() {
  var id = deskProp_('ADVISOR_DESK_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  var f = DriveApp.createFolder(DESK.FOLDER);                    // private: no sharing is ever set on it or its files
  deskProps_().setProperty('ADVISOR_DESK_FOLDER_ID', f.getId());
  return f;
}
function deskLog_(caseId, version, action, advisorContact, advisor, client, clientContact, mode, missing, fileId, sent, result, detail) {
  try {
    var id = deskProp_('ADVISOR_DESK_LOG_ID'), ss = null;
    if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) {} }
    if (!ss) {                                                   // its own private spreadsheet; the fact find sheet is not touched
      ss = SpreadsheetApp.create('RR Branch Advisor Desk log (TEST)');
      deskProps_().setProperty('ADVISOR_DESK_LOG_ID', ss.getId());
      var first = ss.getSheets()[0]; first.setName(DESK.TAB); first.appendRow(DESK.HEAD); first.setFrozenRows(1);
    }
    var sh = ss.getSheetByName(DESK.TAB) || ss.getSheets()[0];
    sh.appendRow([caseId, version, new Date(), action, advisorContact, advisor, client, clientContact, mode, missing, fileId, sent, result, detail]);
  } catch (err) { Logger.log('deskLog_: %s', err); }
}
function deskClean_(v) { return String(v == null ? '' : v).replace(/[\u0000-\u001f]+/g, ' ').trim().slice(0, 2000); }
function deskEsc_(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
/* respond.io compares response values as text: its two branch keys, ok and same, go back as "true"/"false" (26 Dec 2026).
   The PDF pickup (it carries fields) keeps real booleans, since the site reads final and ok as true/false. */
function deskOut_(o) {
  var t = {}; Object.keys(o || {}).forEach(function (k) { t[k] = /^(ok|same|approved|stale)$/.test(k) && typeof o[k] === 'boolean' && !o.fields ? String(o[k]) : o[k]; });
  return ContentService.createTextOutput(JSON.stringify(t)).setMimeType(ContentService.MimeType.JSON);
}
function deskProps_() { return PropertiesService.getScriptProperties(); }
function deskProp_(k) { return String(deskProps_().getProperty(k) || '').trim(); }

/* ── run these from the editor ──────────────────────────────────────────────────────────────────── */

/** Makes the private key once and keeps it in Script properties. Run it once; Google asks for permission the first time. */
function deskSecret() {
  var s = deskProp_('ADVISOR_DESK_SECRET');
  if (s.length < 24) { s = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); deskProps_().setProperty('ADVISOR_DESK_SECRET', s); }
  Logger.log('ADVISOR_DESK_SECRET is set (%s characters).', s.length);
}

/** Safe to run by anyone helping: says what is set and what is missing. Shows no key and no address, and changes nothing. */
function deskStatus() {
  var out = ['Advisor Desk connection, version ' + DESK.VERSION,
    'Desk key: ' + (deskProp_('ADVISOR_DESK_SECRET').length >= 24 ? 'set' : 'not made yet (run deskCheck)'),
    'respond.io token (HELP868_RIO_TOKEN or RESPONDIO_TOKEN): ' + (deskRioToken_() ? 'set' : 'MISSING'),
    'Testing: ' + (deskLive_() ? 'NO, LIVE' : 'yes, test chats only'),
    'This file answers respond.io: ' + (String(doPost).indexOf('deskWebhook_') > -1)];
  try { DriveApp.getFileById(deskProp_('ADVISOR_DESK_FORM_ID') || DESK.FORM_ID).getName(); out.push('Blank Guardian form: found.'); }
  catch (e) { out.push('Blank Guardian form: NOT FOUND (share it with this account, or set ADVISOR_DESK_FORM_ID).'); }
  try { var r = UrlFetchApp.fetch(DESK.PDF_BASE + 'check', { muteHttpExceptions: true });
        out.push('Site desk-pdf: ' + (r.getResponseCode() === 200 && /desk-pdf ready/.test(r.getContentText()) ? 'answering' : 'NOT LIVE YET (' + r.getResponseCode() + ')')); }
  catch (e) { out.push('Site desk-pdf: not reachable.'); }
  Logger.log(out.join('\n'));
}

/** Checks everything the desk needs and prints the private address for respond.io. Changes nothing but the key, if absent. */
function deskCheck() {
  var out = ['Advisor Desk connection, version ' + DESK.VERSION];
  if (deskProp_('ADVISOR_DESK_SECRET').length < 24) deskSecret();
  out.push('Desk key: set.');
  out.push('respond.io token: ' + (deskRioToken_() ? 'set' : 'MISSING'));
  out.push('Testing: ' + (deskLive_() ? 'NO, LIVE' : 'yes, test chats only: ' + deskTesters_().join(', ')));
  out.push('Test emails go to: ' + (deskProp_('ADVISOR_DESK_TEST_TO') || DESK.TEST_TO));
  out.push('This file answers respond.io: ' + (String(doPost).indexOf('deskWebhook_') > -1));
  try { DriveApp.getFileById(deskProp_('ADVISOR_DESK_FORM_ID') || DESK.FORM_ID).getName(); out.push('Blank Guardian form: found.'); }
  catch (e) { out.push('Blank Guardian form: NOT FOUND.'); }
  try { var r = UrlFetchApp.fetch(DESK.PDF_BASE + 'check', { muteHttpExceptions: true });
        out.push('Site desk-pdf: ' + (r.getResponseCode() === 200 && /desk-pdf ready/.test(r.getContentText()) ? 'answering' : 'NOT LIVE YET (' + r.getResponseCode() + ')')); }
  catch (e) { out.push('Site desk-pdf: not reachable.'); }
  var url = ScriptApp.getService().getUrl();
  out.push(url ? 'Private address for respond.io (keep it private): ' + url + '?desk=' + deskProp_('ADVISOR_DESK_SECRET')
               : 'No web app address yet: publish a new version first.');
  Logger.log(out.join('\n'));
}

/* Safe check of why a desk call stopped early. Shows no key, token or address. */
function deskDiag() {
  var out = [];
  var s = deskProp_('ADVISOR_DESK_SECRET');
  out.push('Desk key length ok: ' + (s.length >= 24));
  out.push('Testing only: ' + !deskLive_() + '; test chats: ' + deskTesters_().length);
  var t = deskRioToken_();
  out.push('respond.io token present: ' + (t.length > 0));
  try {
    var r = UrlFetchApp.fetch(DESK.RIO + '/contact/id:' + deskTesters_()[0], { muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + t } });
    out.push('respond.io answers the first test chat: HTTP ' + r.getResponseCode());
  } catch (e) { out.push('respond.io not reachable: ' + e.message); }
  try { var lid = deskProp_('ADVISOR_DESK_LOG_ID'); if (lid) { var sh = SpreadsheetApp.openById(lid).getSheets()[0]; var n = sh.getLastRow();
    sh.getRange(Math.max(2, n - 7), 1, Math.min(8, Math.max(1, n - 1)), sh.getLastColumn()).getValues().forEach(function (row) {
      out.push('LOG ' + row.map(function (x) { return String(x).slice(0, 80); }).join(' | ')); }); } } catch (e) { out.push('Log not readable: ' + e.message); }
  Logger.log(out.join('\n'));
  return out.join('\n');
}
