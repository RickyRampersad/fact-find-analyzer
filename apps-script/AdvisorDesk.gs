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
  VERSION: '2026-12-28n',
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
  HELP868_WA: '18684357868',
  FF_KEYS: ['advisor_ff_you', 'advisor_ff_partner', 'advisor_ff_children', 'advisor_ff_policies', 'advisor_ff_money'],                                  // HELP 868's own WhatsApp number, digits only (e.g. 1868...), for the client link; property HELP868_WA_NUMBER wins
  CLIENT_LINK_DAYS: 7,                              // a client link works for this many days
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
  var tester = deskTesters_().indexOf(contact) > -1, agentStage = !live && !tester && deskStage_() === 'agents';
  if (!live && !tester && !agentStage) return deskStop_('not_a_test_chat', contact, 'action ' + deskClean_(b.action).slice(0, 20));
  /* Everything else is read from the contact in respond.io, not from the post, so nothing typed can break it. */
  var who = deskRio_('get', '/contact/id:' + encodeURIComponent(contact));
  if (!who) return deskStop_('contact_not_found', contact, '');
  var action = deskClean_(b.action || b.advisor_desk_action || 'preview').toLowerCase();
  if (agentStage) {
    /* AGENTS STAGE (28 Dec 2026, Ricky: launch today for agents, stopping at the draft form). Only an agent on the front desk's
       active list (HELP868 Agents, by WhatsApp number) who is also on DESK_AGENTS with a manager, and active in the Agent Skill Bank,
       is served. Only the draft preview and edits run; sending to a client, the client link and approvals stay closed. */
    var ag = deskAgentByPhone_(who.phone);
    if (!ag) return deskStop_('not_an_agent', contact, 'action ' + action.slice(0, 20));
    if (DESK_AGENT_STAGE_ACTIONS.indexOf(action) < 0) {
      if (DESK_AGENT_STAGE_SAY.indexOf(action) > -1) deskRioText_(contact, DESK_NOT_OPEN_YET);
      return deskOut_({ ok: false, reason: 'not_open_yet' });
    }
    live = true;                                         // real labels; email to the agent's own branch address only
    b.advisorEmail = ag.email; b.advisorName = ag.name; b.advisorCode = ag.code; b.agentStage = 'yes';
    (who.custom_fields || []).forEach(function (f) { if (b[f.name] == null) b[f.name] = f.value == null ? '' : f.value; });
  } else {
    (who.custom_fields || []).forEach(function (f) { if (b[f.name] == null) b[f.name] = f.value == null ? '' : f.value; });
    b.advisorName = b.advisorName || deskClean_([who.firstName, who.lastName].join(' '));
  }
  var lock = LockService.getScriptLock();
  try {
    lock.waitLock(25000);
    if (action === 'parse_priorities') return deskOut_(deskParsePriorities_(b));
    if (action === 'bar') return deskOut_(deskBar_(b));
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
        (deskEditHint_(asked + '\n' + mgr) ? '👉 Start with: *' + deskEditHint_(asked + '\n' + mgr) + '*\n' : '') +
        'Tap the part to change below. The new preview comes up when that part is done.');
      return deskOut_({ ok: true, hint: deskEditHint_(asked + '\n' + mgr) || 'none' });
    }
    if (action === 'edit_item') {
      /* EDIT ONE ANSWER BY TAP (27 Dec 2026, Ricky: "button to click every where less typing"): the advisor taps a part, an item and
         the new band; only that answer changes in the saved fact find, so no part has to be tapped through again. */
      var EI = { client_income: ['advisor_ff_you', 'Income'], partner_income: ['advisor_ff_partner', 'Income'], expenses: ['advisor_ff_money', 'Expenses'],
        mortgage: ['advisor_ff_money', 'Mortgage'], loans: ['advisor_ff_money', 'Other loans'], budget: ['advisor_ff_money', 'Budget'],
        emergency: ['advisor_ff_money', 'Emergency fund'], ret_age: ['advisor_ff_extras', 'Retire at'], ret_pct: ['advisor_ff_extras', 'Retire at'] };
      var item = deskClean_(b.edit_item || b.advisor_edit_item).toLowerCase(), val = deskClean_(b.edit_value || b.advisor_edit_value).replace(/[|\n]/g, ' ').slice(0, 40), spec = EI[item];
      if (!spec || !val) return deskOut_({ ok: false, reason: 'bad_item' });
      var oldTxt = deskClean_(b[spec[0]]);
      if (!oldTxt || /^(none|-|not asked)/i.test(oldTxt)) {
        deskRioText_(contact, 'That part was not asked in this fact find, so nothing changed. The preview is below; tap *Edit* to choose another part.');
        return deskOut_({ ok: false, reason: 'part_not_asked' });
      }
      var esc = spec[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), was = '', newTxt;
      if (item === 'ret_age' || item === 'ret_pct') {
        var rm = oldTxt.match(/Retire at (\d+) on (\d+%)/);
        if (!rm) return deskOut_({ ok: false, reason: 'no_retirement' });
        was = item === 'ret_age' ? rm[1] : rm[2];
        var ra = item === 'ret_age' ? val.replace(/\D/g, '') : rm[1], rp = item === 'ret_pct' ? val.replace(/[^\d%]/g, '') : rm[2];
        newTxt = oldTxt.replace(/Retire at \d+ on \d+%/, function () { return 'Retire at ' + ra + ' on ' + rp; });
      } else {
        var re = new RegExp('(^|\\|\\s*)' + esc + ':\\s*([^|]*?)\\s*(?=\\||$)');
        var mm = oldTxt.match(re);
        was = mm ? mm[2] : '';
        newTxt = mm ? oldTxt.replace(re, function (all, pre) { return pre + spec[1] + ': ' + val + ' '; }).replace(/\s+\|/g, ' |').trim() : oldTxt + ' | ' + spec[1] + ': ' + val;
      }
      if (!deskRio_('put', '/contact/id:' + encodeURIComponent(contact), { custom_fields: [{ name: spec[0], value: newTxt.slice(0, 1000) }] })) return deskOut_({ ok: false, reason: 'save_failed' });
      var lbl = { client_income: 'Client\'s income', partner_income: 'Partner\'s income', ret_age: 'Retirement age', ret_pct: 'Retirement income wanted' }[item] || spec[1];
      deskRioText_(contact, '✏️ *' + lbl + '*\nWas: ' + (was || 'not given') + '\nNow: *' + val + '*\n\nThe new preview is coming up.');
      return deskOut_({ ok: true, same: was === val ? 'true' : 'false' });
    }
    /* CLIENT LINK (26-27 Dec 2026, Ricky: "do you wish to send it for a client, or ... complete it yourself?"; "the less input a client
       and an agent have, it's the better"). The agent forwards one link; it opens HELP 868 with a short first line and a code that
       ties the chat to the agent. The link holds no client details. The client taps a short needs check; the answers go to the agent,
       who picks the plan and premium as usual. Nothing is sent to anyone but the agent and the client who used the code. */
    if (action === 'client_link') {
      var num = (deskProp_('HELP868_WA_NUMBER') || DESK.HELP868_WA).replace(/\D/g, '');
      if (!num) { deskRioText_(contact, 'The client link is not switched on yet: HELP 868\'s WhatsApp number still has to be added. Tap *Do it myself* for now.'); return deskOut_({ ok: false, reason: 'no_number' }); }
      /* Everything the client sees comes from their agent by name (28 Dec 2026, Ricky). No full name on the branch list, no link. */
      var agentFull = deskClean_(b.advisorName).replace(/\s+/g, ' ');
      if (agentFull.split(' ').length < 2 || !DESK_AGENTS[agentFull.toLowerCase()]) {
        deskRioText_(contact, 'I could not make the client link because your full name is not on the branch agent list here, and the client must see who it is from. Please ask the branch office to add it, or tap *Do it myself* for now.');
        return deskOut_({ ok: false, reason: 'agent_not_named' });
      }
      var code = 'FF-' + Utilities.getUuid().replace(/[^A-Z0-9]/gi, '').toUpperCase().replace(/[O0I1]/g, '').slice(0, 5);
      deskProps_().setProperty('ffinv_' + code, JSON.stringify({ agent: contact, agentName: deskClean_(b.advisorName), at: Date.now(), used: '' }));
      deskProps_().setProperty('fflast_' + contact, code);
      var hello = 'Hello, I would like to start my needs check with ' + agentFull + '. My code is ' + code + '.';
      /* TEST, one chat as agent and client (28 Dec 2026): the live check puts the client's first message in the code field,
         the way the desk does for a real client, so the real client check can start without anyone tapping. Never in live use. */
      if (!live && deskClean_(b.test_write_code) === 'yes') deskRio_('put', '/contact/id:' + encodeURIComponent(contact), { custom_fields: [{ name: 'advisor_ff_code', value: hello }] });
      var agentFirst = deskClean_(b.advisorName).split(/\s+/)[0] || 'your agent';
      deskRioText_(contact, '🔗 *Client link ready* (' + code + ')\nForward the next message to your client. It holds no client details, and it works for ' + DESK.CLIENT_LINK_DAYS + ' days. You get the answers here when your client finishes.');
      deskRioText_(contact, 'Hello. This is ' + agentFull + ', your Guardian Life agent with the Ricky Rampersad Branch.\n\nPlease tap the link below to complete a short needs check on WhatsApp with our Advisor Desk. It takes about 3 minutes and is all taps. Your answers come only to me.\n\nhttps://wa.me/' + num + '?text=' + encodeURIComponent(hello) + '\n\nThank you,\n' + agentFirst);
      return deskOut_({ ok: true, code: code, ff_code: code });
    }
    if (action === 'client_claim') {
      var cc = deskClean_(b.advisor_ff_code).toUpperCase().match(/FF-[A-Z2-9]{5}/), inv = null;
      /* TEST, one chat as agent and client: the automatic check may not carry the code, so use this chat's newest link. */
      if (!cc && !live && deskClean_(b.test_client_name) && deskProp_('fflast_' + contact)) cc = [deskProp_('fflast_' + contact)];
      /* The desk may not copy the message into the field: read the client's own newest messages for the code (28 Dec 2026). */
      if (!cc) cc = deskFfCodeFromChat_(contact);
      if (cc) { try { inv = JSON.parse(deskProp_('ffinv_' + cc[0]) || 'null'); } catch (x) { inv = null; } }
      var fresh = inv && Date.now() - inv.at < DESK.CLIENT_LINK_DAYS * 86400000;
      if (!fresh || (inv.used && String(inv.used) !== String(contact))) {
        deskFfStatus_(contact, 'bad_code', null);
        deskRioText_(contact, 'Thank you for your message. That needs-check code has expired or was already used. Please ask ' + (inv && inv.agentName ? inv.agentName : 'your agent') + ' to send you a new link.');
        return deskOut_({ ok: false, reason: inv ? 'expired_or_used' : 'no_code' });
      }
      inv.used = contact; inv.started = Date.now(); deskProps_().setProperty('ffinv_' + cc[0], JSON.stringify(inv));
      deskProps_().setProperty('ffclient_' + contact, cc[0]);
      /* TEST, one chat as agent and client: a made-up client name from the check, never in live use. */
      var tname = !live && String(inv.agent) === String(contact) ? deskClean_(b.test_client_name).slice(0, 60) : '';
      var cn = (tname || deskClean_([who.firstName, who.lastName].join(' '))).split(/\s+/)[0] || 'there';
      /* Start from empty answers on the client's contact, so an answer that fails to save cannot be replaced by an older one. */
      deskRio_('put', '/contact/id:' + encodeURIComponent(contact), { custom_fields: DESK.FF_KEYS.map(function (k) { return { name: k, value: '' }; }) });
      deskFfStatus_(contact, 'claimed', inv.agentName || 'your agent');
      deskRioText_(contact, '🏛️ *RICKY RAMPERSAD BRANCH · ADVISOR DESK*\nHello ' + cn + '. ' + (inv.agentName || 'Your agent') + ' asked us to help you with a short needs check for your Guardian Life planning.\n\n' +
        '🔒 Your answers go only to ' + (inv.agentName || 'your agent') + ', who uses them to suggest suitable cover. Please do not send ID, bank or medical details here. Every amount is a range; tap the closest.\n\nIt takes about 3 minutes, all taps. Here is the first question.');
      return deskOut_({ ok: true, agent_name: inv.agentName || 'your agent' });
    }
    if (action === 'client_done' || action === 'client_stalled') {
      var code2 = deskProp_('ffclient_' + contact), inv2 = null;
      try { inv2 = JSON.parse(deskProp_('ffinv_' + code2) || 'null'); } catch (x) { inv2 = null; }
      if (!inv2 || String(inv2.used) !== String(contact)) { if (action === 'client_done') deskFfStatus_(contact, 'not_saved', null); return deskOut_({ ok: false, reason: 'no_invite' }); }
      var agent = String(inv2.agent), tname2 = !live && agent === String(contact) ? deskClean_(b.test_client_name).slice(0, 60) : '';
      var clientName = tname2 || deskClean_([who.firstName, who.lastName].join(' ')) || 'Your client';
      if (action === 'client_stalled') {
        if (agent !== String(contact)) deskRioText_(agent, '⏳ ' + clientName + ' started the needs check (' + code2 + ') but has not finished it yet. They can send the same link message again to start over, or you can tap *Do it myself* with them.');
        else deskRioText_(agent, '⏳ TEST. The client has not finished the needs check (' + code2 + ') yet.');
        return deskOut_({ ok: true });
      }
      var keys = DESK.FF_KEYS;
      var gapsIn = keys.filter(function (k) { return !deskClean_(b[k]); });
      if (!/Household:/.test(deskClean_(b.advisor_ff_you)) || !/Mortgage:/.test(deskClean_(b.advisor_ff_money)) || !/Budget:/.test(deskClean_(b.advisor_ff_money))) gapsIn.push('check');
      if (gapsIn.length) {
        deskFfStatus_(contact, 'not_saved', null);
        deskRioText_(contact, 'Sorry, some of your answers did not save, so nothing was sent to ' + (inv2.agentName || 'your agent') + '. Please send the same link message again to start over.');
        if (agent !== String(contact)) deskRioText_(agent, '⚠️ ' + clientName + '\'s needs check (' + code2 + ') did not save in full, so nothing was passed on. They have been asked to start again.');
        return deskOut_({ ok: false, reason: 'answers_incomplete', missing: gapsIn.join(',') });
      }
      var copy = keys.map(function (k) { return { name: k, value: deskClean_(b[k]) || 'None' }; }).concat([
        { name: 'advisor_ff_pol2', value: '-' }, { name: 'advisor_ff_pol3', value: '-' }, { name: 'advisor_ff_pol4', value: '-' },
        { name: 'advisor_ff_extras', value: 'Not asked (quick review)' }, { name: 'advisor_ff_mode', value: 'Quick review' },
        { name: 'advisor_client_name', value: clientName }, { name: 'advisor_client_email', value: '' }, { name: 'advisor_rec_n', value: '0' },
        { name: 'advisor_rec1', value: '' }, { name: 'advisor_rec2', value: '' }, { name: 'advisor_rec3', value: '' }, { name: 'advisor_rec4', value: '' },
        { name: 'advisor_change_note', value: '' }, { name: 'advisor_ff_nis_amt', value: '' }, { name: 'advisor_ff_pension_amt', value: '' }, { name: 'advisor_ff_ret_savings', value: '' }]);
      if (!deskRio_('put', '/contact/id:' + encodeURIComponent(agent), { custom_fields: copy })) {
        deskFfStatus_(contact, 'not_saved', null);
        deskRioText_(contact, 'Sorry, your answers did not reach ' + (inv2.agentName || 'your agent') + ' just now. Please send the same link message again in a few minutes.');
        return deskOut_({ ok: false, reason: 'agent_save_failed' });
      }
      inv2.done = Date.now(); deskProps_().setProperty('ffinv_' + code2, JSON.stringify(inv2)); deskProps_().deleteProperty('ffclient_' + contact);
      var mins = inv2.started ? Math.max(1, Math.round((inv2.done - inv2.started) / 60000)) : '';
      deskRioText_(agent, '📋 FACT FIND ANSWERS (from ' + clientName + ', by WhatsApp, ' + code2 + (mins ? ', ' + mins + ' min' : '') + ')\n' +
        '1. Your client: ' + clientName + ' (email not asked)\n' +
        '2. Client: ' + copy[0].value + '\n3. Partner: ' + copy[1].value + '\n4. Children: ' + copy[2].value + '\n5. Existing policies: ' + copy[3].value +
        '\n6. Extras: Not asked (quick review)\n7. Money and goals: ' + copy[4].value + '\nStill to ask in person: email, NIS, work pension, whether any policy is being replaced, medical, and page two (say *page two*: date of birth, contact number, occupation, family)' + (/not sure/i.test(copy[3].value) ? ', what cover they already hold' : '') + '.');
      deskFfStatus_(contact, 'sent', null);
      deskRio_('put', '/contact/id:' + encodeURIComponent(agent), { custom_fields: [{ name: 'advisor_ff_ready', value: code2 + '.' + Date.now() }] });
      return deskOut_({ ok: true, same: agent === String(contact) ? 'true' : 'false' });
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
  /* The date of birth stays with the case: a later preview (after an edit, or after *skip* at Submit) keeps it. */
  if (!values.fields['Date of Birth ddmmyyyy'] && c.data && c.data.fields && deskDate_(c.data.fields['Date of Birth ddmmyyyy'])) {
    values.fields['Date of Birth ddmmyyyy'] = c.data.fields['Date of Birth ddmmyyyy'];
    values.missing = values.missing.filter(function (x) { return !/^Date of birth/.test(x); });
    values.addendum = values.addendum.filter(function (x) { return !/^- Date of birth/.test(x); });
    values.pageTwo = deskPageTwoGaps_(values.fields, values.checks, b);
  }
  c.data = { fields: values.fields, checks: values.checks, tag: tag, name: deskFileName_(client, c.version) };
  c.missing = values.missing; c.summary = values.summary; c.gaps = (values.gaps || []).slice(0, 8); c.status = 'previewed';
  c.addendum = values.addendum.map(function (x) { return String(x).slice(0, 400); }).slice(0, 40);
  c.advisorName = deskClean_(b.advisorName); c.advisorCode = deskAgentCode_(b);
  c.advisorEmail = deskClean_(b.advisorEmail); c.clientEmail = deskClean_(b.advisor_client_email);
  c.mode = deskClean_(b.advisor_ff_mode); c.pageTwo = values.pageTwo || [];
  c.clientSummary = deskClientSummary_(b);
  deskSaveCase_(c);

  /* ADVISOR-ONLY ADDENDUM (26 Dec 2026, Ricky): the agent and the agent's direct manager only. Built from c.addendum,
     which no client path reads: the client's WhatsApp, the client's email and the DocuSign copy all use c.data.
     SPEED (27 Dec 2026): the four files (form and addendum, for the email and for the chat) are made at the same time. */
  var add = deskAddendumData_(c);
  var got = deskPdfMany_(c, [{ data: c.data, via: 'advisor email', blob: true }, { data: c.data, via: 'advisor chat' },
                             { data: add, via: 'advisor email addendum', blob: true }, { data: add, via: 'advisor chat addendum' }]);
  var pdf = got[0].blob;
  if (!pdf) throw new Error('The form could not be filled.');
  var wa = deskSendPdfUrl_(advisor, got[1].url);
  var addPdf = got[2].blob, waAdd = deskSendPdfUrl_(advisor, got[3].url);
  var file = deskFolder_().createFile(pdf.copyBlob().setName(tag + c.data.name));   // private record copy, no sharing set
  var to = live ? c.advisorEmail : deskProp_('ADVISOR_DESK_TEST_TO') || DESK.TEST_TO;
  var manager = deskManager_(c.advisorName);
  if (to) MailApp.sendEmail({ to: to, subject: tag + 'Fact find draft for ' + client, htmlBody: deskAdvisorEmail_(c, live) +
      (live ? '' : '<p style="color:#a00">TEST: in live use, the agent\'s direct manager (' + deskEsc_(manager) + ') would be copied on this email. Nobody was copied.</p>'),
    attachments: addPdf ? [pdf, addPdf] : [pdf], name: 'Insurance Advisor Desk' });
  deskRioText_(advisor, (wa ? '📎 The filled Guardian form is above. It is in your email too.'
    : '⚠️ The form could not be added to this chat just now. It is in your email. Say *preview* to try again.') +
    (c.pageTwo.length ? '\n\n⚠️ *Page two (Know Your Client) is not complete*, so *Submit to client* stays closed:\n' + c.pageTwo.map(function (x) { return '• ' + x; }).join('\n') +
      '\nSay *page two* to fill these in.' : '\n✅ Page two (Know Your Client) is complete.') +
    (b.agentStage === 'yes' ? '\n\n📝 This is your draft. *Submit to client* is not open on WhatsApp yet: take it to your client\'s approval, your manager\'s check and DocuSign the way you do today.' : '') +
    (waAdd ? '\n🔒 The advisor-only addendum (workings and what is still to collect) is above too. It is for you and your manager, never the client.' : ''));
  /* FACTFIND360 MY DRAFTS (28 Dec 2026): after the agent has the preview, the same fact find is saved as their website draft.
     Off unless ADVISOR_DESK_SITE_DRAFTS is yes. It runs last and never stops the preview. */
  var siteDraft = '';
  if (deskProp_('ADVISOR_DESK_SITE_DRAFTS').toLowerCase() === 'yes') {
    try { var sAgent = deskSiteAgent_(b, live); siteDraft = !sAgent ? 'site draft: no agent' : deskSaveSiteDraft_(c, b, sAgent, true) ? 'site draft saved' : 'site draft not saved'; }
    catch (e) { siteDraft = 'site draft error'; Logger.log('site draft: %s', e); }
  }
  deskLog_(c.id, c.version, 'preview', advisor, c.advisorName, client, '', c.mode, c.missing.join('; '), file.getId(),
    [wa ? 'WhatsApp PDF' : '', to ? 'email ' + (live ? 'advisor' : 'test address') : '', siteDraft].filter(String).join('; '), 'ok', '');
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
  /* PAGE TWO FIRST (28 Dec 2026): nothing goes to the client until page two is complete on the form itself. */
  var g2 = deskPageTwoGaps_(c.data.fields, c.data.checks, b);
  if (g2.length) {
    deskSaveCase_(c);
    try { deskRio_('put', '/contact/id:' + encodeURIComponent(advisor), { custom_fields: [{ name: 'advisor_step', value: 'Page two fix' }] }); } catch (x) {}
    deskLog_(c.id, c.version, 'send blocked', advisor, c.advisorName, c.client, '', c.mode, 'page two: ' + g2.join('; '), '', via, 'page two', '');
    return { ok: false, reason: 'page_two', gaps: g2 };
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
  if (r.reason === 'page_two') return '⚠️ Not sent: page two (Know Your Client) is not complete, so nothing went to your client.\n\nStill needed:\n' +
    (r.gaps || []).map(function (x) { return '• ' + x; }).join('\n') + '\n\nSay *page two* to fill these in. The new preview comes up when you finish.';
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
    try { deskRioText_(c.clientContact, 'That answer was for an earlier version of your needs analysis from ' + (c.advisorName || 'your agent') + '. The latest version (' + c.version + ') is in this chat; please use its buttons.'); } catch (x) {}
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
    deskRioText_(c.clientContact, '🎉 *Thank you' + (first ? ', ' + first : '') + '!* ' + (c.advisorName || 'Your agent') + ' has your approval of the fact find.\n\n' +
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
/* EDIT ALL TAPS (27 Dec 2026, Ricky: "button to click every where less typing"): the part to tap first, from what was asked. */
function deskEditHint_(t) {
  t = String(t || '').toLowerCase(); if (!t.trim()) return '';
  if (/premium|cover|plan|recommend|amount|sum assured|cheaper|cost/.test(t)) return 'Recommendations';
  if (/income|expense|mortgage|loan|debt|budget|priorit|goal|emergency/.test(t)) return 'Money and goals';
  if (/policy|policies|insurer|existing/.test(t)) return 'Existing policies';
  if (/retire|pension|nis|asset|saving|invest|house|home value/.test(t)) return 'Assets and retirement';
  if (/partner|spouse|wife|husband/.test(t)) return 'Partner';
  if (/child|son|daughter|kid|school/.test(t)) return 'Children';
  return '';
}
function deskManagerContact_(c, live) { return live ? '' : (deskProp_('ADVISOR_DESK_RICKY_CONTACT') || DESK.TEST_CONTACTS.split(',')[0]); }
function deskRecs_(c) {
  var f = (c.data && c.data.fields) || {}, per = { month: 1, monthly: 1, annual: 1 / 12, annually: 1 / 12, year: 1 / 12, yearly: 1 / 12, quarterly: 1 / 3, quarter: 1 / 3, 'half-yearly': 1 / 6, 'semi-annual': 1 / 6, 'semi-annually': 1 / 6 };
  return ['Advisors Recommendation', 'Advisors Recommendation-0', 'Advisors Recommendation-1'].map(function (k) { return f[k]; }).filter(Boolean).map(function (r) {
    var parts = String(r).split(/,\s+/), plan = String(parts[0] || '').replace(/\s*\([^)]*\)\s*$/, '');
    var cover = parts[1] ? deskNum_(parts[1]) : null, pm = String(parts.slice(2).join(' ')), am = pm.replace(/,/g, '').match(/\d+(?:\.\d+)?/), amt = am ? +am[0] : null;
    var freq = (pm.match(/(semi-annually|semi-annual|half-yearly|monthly|month|annually|annual|yearly|year|quarterly|quarter)/i) || [])[1];
    var monthly = amt != null ? amt * (per[String(freq || 'monthly').toLowerCase()] || 1) : null;
    var prem = amt == null ? '' : deskMoney_(amt) + (!freq || /month/i.test(freq) ? ' a month' : /quarter/i.test(freq) ? ' a quarter' : /half|semi/i.test(freq) ? ' every six months' : ' a year');
    var kind = /critical|rejuvenator|illness/i.test(r) ? 'ci' : /accident|PA \+|praesidia/i.test(r) ? 'pa' : /pension|annuity|life secure|lifestyle|saving|reliance|ipi|health/i.test(r) ? 'other' : 'life';
    return { text: [plan, cover != null ? deskMoney_(cover) : (/^not applicable/i.test(parts[1] || '') ? '' : parts[1]), prem].filter(Boolean).join(', '), cover: cover, monthly: monthly, kind: kind };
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
  var ff = (c.data && c.data.fields) || {}, recs = deskRecs_(c), income = deskVal_('money', ff['Monthly Income']);
  var sum = function (k) { return recs.reduce(function (t, r) { return r.cover != null && r.kind === k ? t + r.cover : t; }, 0); };
  var prem = recs.reduce(function (t, r) { return r.monthly != null ? t + r.monthly : t; }, 0), cover = sum('life'), ci = sum('ci');
  var budget = deskVal_('budget', String(ff['House 19'] || '').replace(/^.*\(/, '').replace(/ a month\)$/, '')) || null;
  var bm = String(ff['House 19'] || '').match(/\(\$([\d,]+) a month\)/); if (bm) budget = +bm[1].replace(/,/g, '');
  /* NEEDS AND GAPS (27 Dec 2026, Ricky: "Add them"): the needs table from the form, so the manager sees the analysis before deciding. */
  var needs = ['', '-0', '-1', '-2', '-3', '-4'].map(function (s) { return ff['Need' + s] ? '• ' + ff['Need' + s] + ': *' + ff['Value' + s] + '*' + (ff['Description' + s] ? ' (' + ff['Description' + s] + ')' : '') : ''; }).filter(String);
  var today = Utilities.formatDate(new Date(), 'America/Port_of_Spain', 'd MMM yyyy'), approvedDay = String(c.approvedOn || '').replace(/,.*$/, '');
  var lines = ['🏛 *ADVISOR DESK · MANAGER CHECK*' + (live ? '' : ' (TEST)'),
    c.client + ' approved their fact find ' + (approvedDay && approvedDay !== today ? 'on ' + approvedDay : 'today') + ' (version ' + c.version + ').',
    '👤 *Agent:* ' + (c.advisorName || 'not named'),
    '📋 *Recommended:* ' + (recs.length ? recs.map(function (r) { return r.text; }).join('; ') : 'none picked')];
  if (c.gaps && c.gaps.length) needs = c.gaps.map(function (g) { return '• ' + g; });
  if (needs.length) lines.splice(3, 0, '🎯 *Needs and gaps* (from the tapped answers' + (c.gaps && c.gaps.length ? '; ★ = client\'s priority' : '') + ')\n' + needs.join('\n'));
  if (income && prem) lines.push('📊 *Premium:* about ' + Math.round(prem / income * 100) + '% of the client\'s monthly income' + (budget ? '; budget ' + deskMoney_(budget) + ' a month' + (prem > budget ? ' ⚠️ picks total ' + deskMoney_(prem) + ', over budget' : '') : ''));
  if (income && cover) lines.push('🛡 *Life cover:* about ' + (cover / (income * 12)).toFixed(1) + ' times yearly income' + (ci ? '; serious illness ' + deskMoney_(ci) : ''));
  else if (ci) lines.push('🛡 *Serious illness cover:* ' + deskMoney_(ci));
  lines.push('📎 The typed form and the agent\'s workings are below.');
  deskRioText_(mgr, lines.join('\n'));
  var mg = deskPdfMany_(c, [{ data: deskFinalData_(c), via: 'manager chat' }, { data: deskAddendumData_(c), via: 'manager chat addendum' }]);
  var sent = deskSendPdfUrl_(mgr, mg[0].url) && deskSendPdfUrl_(mgr, mg[1].url);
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
/* PAGE TWO, KNOW YOUR CLIENT (28 Dec 2026, Ricky: with product advice only "page two is mandatory"; the ID number is optional).
   A real date as dd/mm/yyyy, not in the future, or ''. */
/* Priorities on one screen (28 Dec 2026, Ricky: "multi-select instead of one by one"). The agent types the numbers of
   the needs in order, up to five: "5, 6, 8", "5 6 8", "568" or one number. Repeats and anything outside 1 to 9 are
   dropped. Answers the workflow with the labels; the full order is kept for the contact (deskpri_<contact>). */
var DESK_PRIORITIES = ['Protect my family', 'Pay off my home', 'Children\'s education', 'Health costs', 'Serious illness',
  'Income if disabled', 'Accident cover', 'Retirement income', 'Savings/investing'];
function deskParsePriorities_(b) {
  /* respond.io does not read this script's answers back, so the result goes onto the contact: advisor_ff_pri holds the
     needs in order and advisor_ff_status says pri_ok or pri_bad for the workflow's branch (28 Dec 2026, live test). */
  var text = String(b.text ? b.text : (b.advisor_edit_value == null ? '' : b.advisor_edit_value)).slice(0, 200), picks = [];
  text.split(/[^0-9]+/).forEach(function (tok) {
    if (!tok || /0/.test(tok)) return;                       // 10, 0 and the like are not on the list
    tok.split('').forEach(function (d) { var n = +d; if (n >= 1 && n <= 9 && picks.indexOf(n) < 0 && picks.length < 5) picks.push(n); });
  });
  var contact = deskClean_(b.contactId).replace(/\D+/g, '');
  if (!picks.length) {
    try { deskRio_('put', '/contact/id:' + encodeURIComponent(contact), { custom_fields: [{ name: 'advisor_ff_status', value: 'pri_bad' }] }); } catch (x) {}
    return { ok: 'false' };
  }
  var labels = picks.map(function (n) { return DESK_PRIORITIES[n - 1]; });
  try { deskProps_().setProperty('deskpri_' + contact, JSON.stringify(labels)); } catch (e) {}
  try { deskRio_('put', '/contact/id:' + encodeURIComponent(contact), { custom_fields: [
    { name: 'advisor_ff_pri', value: labels.join(', ') }, { name: 'advisor_ff_status', value: 'pri_ok' }] }); } catch (x) {}
  return { ok: 'true', p1: labels[0], p2: labels[1] || 'No second priority', p3: labels[2] || '-', p4: labels[3] || '-', p5: labels[4] || '-',
    all: labels.join(', '), show: labels.map(function (l, i) { return (i + 1) + '. ' + l; }).join('\n') };
}
/* PROGRESS BAR (28 Dec 2026, Ricky: no blue; a percentage in the bar, 0 to 100 in steps of 5). Each part of the fact find
   calls 'bar' with its key; the bar goes onto the contact (advisor_ff_bar) and the questions show {{$contact.advisor_ff_bar}},
   so colours and wording change here with no workflow change. Orange below 40, yellow 40 to 75, green from 80. */
var DESK_BAR = { start: 0, client: 10, about: 20, page2: 30, partner: 35, children: 40, cover: 50, extras: 60,
  money: 70, priorities: 75, goals: 80, check: 85, recs: 90, done: 100 };
function deskBarText_(p) {
  var c = p < 40 ? '\uD83D\uDFE7' : p < 80 ? '\uD83D\uDFE8' : '\uD83D\uDFE9', n = Math.floor(p / 10), s = '';
  for (var i = 0; i < n; i++) s += c;
  s = (s + ' ' + p + '% ' + new Array(10 - n + 1).join('\u2B1C')).trim();
  if (p >= 100) s += '\n_Fact find complete_'; else if (p >= 90) s += '\n_Almost finished_';
  return s;
}
function deskBar_(b) {
  var key = deskClean_(b.part).toLowerCase(), p = DESK_BAR[key];
  if (p == null) return { ok: 'false' };
  var contact = deskClean_(b.contactId).replace(/\D+/g, '');
  try { deskRio_('put', '/contact/id:' + encodeURIComponent(contact), { custom_fields: [{ name: 'advisor_ff_bar', value: deskBarText_(p) }] }); } catch (x) {}
  return { ok: 'true', pct: p };
}

function deskDate_(t) {
  var raw = String(t == null ? '' : t).trim(), m = raw.match(/^(\d{1,2})[\/.\- ](\d{1,2})[\/.\- ](\d{4})$/);
  if (!m) m = raw.match(/^(\d{2})(\d{2})(\d{4})$/);       // eight digits, day month year: 14021986 (Ricky, 28 Dec 2026)
  if (!m) return '';
  var d = +m[1], mo = +m[2], y = +m[3], dt = new Date(y, mo - 1, d);
  if (y < 1900 || dt.getFullYear() !== y || dt.getMonth() !== mo - 1 || dt.getDate() !== d || dt.getTime() > Date.now()) return '';
  return ('0' + d).slice(-2) + '/' + ('0' + mo).slice(-2) + '/' + y;
}
/* People typed in the chat, e.g. "Ava John 03/05/2015 F", one a line or separated by commas: name, date of birth, sex if typed. */
function deskPeople_(t, max) {
  var out = [], re = /([A-Za-z][A-Za-z.'\- ]*?)\s*[,:]?\s*(\d{1,2}[\/.\-]\d{1,2}[\/.\-]\d{4})(?:\s*[,(]?\s*(male|female|boy|girl|m|f)\b\)?)?/gi, m;
  String(t == null ? '' : t).replace(/[\u0000-\u0009\u000b-\u001f]+/g, ' ').slice(0, 1000).replace(re, function (all, name, dob, sex) {
    if (out.length < (max || 3)) out.push({ name: name.replace(/\s+/g, ' ').trim().slice(0, 40), dob: deskDate_(dob), typed: dob,
      sex: /^(m|male|boy)$/i.test(sex || '') ? 'M' : /^(f|female|girl)$/i.test(sex || '') ? 'F' : '' });
    return all;
  });
  return out;
}
/* What page two still lacks on the filled form. Submit to the client stays closed until this list is empty. */
function deskPageTwoGaps_(fields, checks, b) {
  var f = fields || {}, ck = checks || [], g = [], has = function (k) { return !!String(f[k] == null ? '' : f[k]).trim(); };
  var tick = function (re) { return ck.some(function (k) { return re.test(k); }); };
  var you = deskParse_(b.advisor_ff_you), hh = String(you.household || '');
  if (!has('Full Name')) g.push('Client\'s full name');
  if (!deskDate_(f['Date of Birth ddmmyyyy'])) g.push('Client\'s date of birth');
  if (!/common/i.test(you.marital || '') && !tick(/^CheckBox[2-7]$/)) g.push('Marital status');
  if (!has('Email Address')) g.push('Email address');
  if (!has('Contact Number')) g.push('Contact number');
  if (!tick(/^CheckBox(8|9|10|11)$/)) g.push('Employment status');
  if (!has('Monthly Income')) g.push('Monthly income');
  if (!has('Current Occupation')) g.push('Current occupation');
  if (!has('Monthly Amount') && !has('1')) g.push('Other sources of income (or none)');
  if (/couple|partner/i.test(hh) && !(has('Spouse') && deskDate_(f['Spouse-0']))) g.push('Spouse or partner: full name and date of birth');
  if (/child|parent|family/i.test(hh) && !(has('Child 1') && deskDate_(f['Child 1-0']))) g.push('Children: name and date of birth of each child');
  [2, 3].forEach(function (n) { if (has('Child ' + n) && !deskDate_(f['Child ' + n + '-0'])) g.push('Child ' + n + ': date of birth'); });
  if (!has('Company')) g.push('Existing insurance (or none)');
  return g;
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
/* BAND VALUES (27 Dec 2026): one table, the same as the desk assistant's, so the form and the analysis agree. */
var DESK_BANDS = {
  age: [[/^18/, 25], [/^31/, 33], [/^36/, 38], [/^41/, 43], [/^46/, 48], [/^51/, 53], [/^56/, 58], [/^61/, 63], [/^66/, 68]],
  money: [[/^under \$8,000/i, 6000], [/^\$8,000 to/i, 11500], [/^\$15,000 to/i, 20000], [/^\$25,000 to/i, 32000], [/^\$40,000 to/i, 50000], [/^\$40,000 or more/i, 45000], [/^\$60,000 or more/i, 70000]],
  mortgage: [[/^(no|none)/i, 0], [/^under \$500/i, 250000], [/^\$500k/i, 750000], [/^\$1m/i, 1500000], [/^\$2m/i, 2500000]],
  loans: [[/^(no|none)/i, 0], [/^under \$50/i, 25000], [/^\$50k/i, 125000], [/^\$200k/i, 350000], [/^\$500k or more/i, 600000]],
  cover: [[/^under \$100/i, 50000], [/^\$100k/i, 175000], [/^\$250k/i, 375000], [/^\$500k/i, 750000], [/^\$1m/i, 1500000], [/^\$2m/i, 2500000]],
  budget: [[/^under \$300/i, 250], [/^\$300 to/i, 450], [/^\$600 to/i, 800], [/^\$1,000 to/i, 1500], [/^\$2,000 to/i, 3000], [/^\$4,000 or more/i, 4000]]
};
function deskVal_(kind, t) {
  t = deskClean_(t); if (!t || /^(-|not asked|prefer not)/i.test(t)) return null;
  var row = (DESK_BANDS[kind] || []).filter(function (r) { return r[0].test(t); })[0];
  return row ? row[1] : deskBand_(t);
}
function deskMoney_(x) { return x == null ? '' : '$' + Math.round(x).toLocaleString('en-US'); }
function deskSaveFor_(fund, years, rate) {       // monthly saving at the start of each month to reach fund
  var r = rate / 12, n = Math.max(1, Math.round(years * 12));
  return fund * r / (Math.pow(1 + r, n) - 1) / (1 + r);
}

/* AGENT NUMBER (26 Dec 2026): the form's Agent # box. Taken from what the desk was sent, else from the FactFind360 agent
   list (codes and names only, copied from ffproject.html AGENT_ROSTER). Blank and listed as missing when neither has it. */
var DESK_AGENTS = {   // 28 Dec 2026, Ricky: Akaash approves his team (Darryl, Malcolm, Fawwaz, Stephanie, Daniel, Rajiv); Ricky approves everyone else, Akaash included. People who have left are not listed.
  'ricky rampersad': { code: 'A00427', mgr: 'ricky' },
  'narissa mohammed': { code: 'A01066', mgr: 'ricky' },
  'premchand dookran': { code: 'A03522', mgr: 'ricky' },
  'akaash kalladeen': { code: 'A06869', mgr: 'ricky' },
  'joy barbara sammah': { code: 'A07347', mgr: 'ricky' },
  'faizal mohammed': { code: 'A07350', mgr: 'ricky' },
  'meera persad khan': { code: 'A08413', mgr: 'ricky' },
  'petra chadee': { code: 'A09088', mgr: 'ricky' },
  'randolph gonzales': { code: 'A09311', mgr: 'ricky' },
  'neil ramnanan': { code: 'A10024', mgr: 'ricky' },
  'varun seegolam': { code: 'A10428', mgr: 'ricky' },
  'darryl manick': { code: 'A11238', mgr: 'akaash' },
  'malcolm sooknanan': { code: 'A12001', mgr: 'akaash' },
  'fawwaz mohamed': { code: 'A12397', mgr: 'akaash' },
  'stephanie rajkumar': { code: 'A12408', mgr: 'akaash' },
  'jamil khan': { code: 'A12663', mgr: 'ricky' },
  'daniel bhagwandas': { code: 'A13682', mgr: 'akaash' },
  'felicia rampersad': { code: 'A13710', mgr: 'ricky' },
  'rajiv soodoo': { code: 'A14158', mgr: 'akaash' }
};
var DESK_MANAGERS = { ricky: 'Ricky Rampersad', akaash: 'Akaash Kalladeen' };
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
  if (/^just me/i.test(you.household || '')) you.household = 'Single'; else if (/partner/i.test(you.household || '')) you.household = 'Couple';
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
  var income = deskVal_('money', you.income), expenses = deskVal_('money', money.expenses), budget = deskVal_('budget', money.budget);
  var mort = deskVal_('mortgage', money.mortgage) || 0, loans = deskVal_('loans', money['other loans']) || 0;
  var insured = /^yes/i.test(money['loans insured'] || ''), someInsured = /^some/i.test(money['loans insured'] || '');
  var ageMid = deskVal_('age', you.age);
  var male = !/^f/i.test(you.sex || 'M');
  var partner = String(b.advisor_ff_partner || ''), kids = String(b.advisor_ff_children || '');
  var hasPartner = !/^\s*(none|-|no)?\s*$/i.test(partner), hasKids = !/^\s*(none|-|no)?\s*$/i.test(kids) && !/^\s*other dependants/i.test(kids);
  var pa = deskParse_(partner), kd = deskParse_(kids);
  var otherDeps = kd['other dependants'] && !/^(no|none)/i.test(kd['other dependants']);
  var dependants = hasPartner || hasKids || !!otherDeps;
  var f = {}, checks = [], missing = [], notes = [];
  var pad = /product advice/i.test(String(b.advisor_ff_mode || '')), kyc = deskParse_(b.advisor_ff_kyc), hh = String(you.household || '');
  var PAD = 'Not completed: the client chose to receive information relevant to a specific product or need only.';

  /* page 1 */
  var agentCode = deskAgentCode_(b);
  f['Textfield'] = client; f['Textfield-0'] = deskClean_(b.advisorName); f['Textfield-1'] = agentCode;
  if (!agentCode) missing.push('Agent number (advisor not found in the FactFind360 agent list)');
  /* page 2 */
  f['Full Name'] = client;
  var em = deskClean_(b.advisor_client_email); if (em && !/^(-|none|no email)$/i.test(em)) f['Email Address'] = em;
  var dobOk = deskDate_(b.advisor_client_dob); if (dobOk) f['Date of Birth ddmmyyyy'] = dobOk;
  var cph = deskPhone_(b.advisor_client_phone); if (cph) f['Contact Number'] = cph.replace(/^\+1868(\d{3})(\d{4})$/, '(868) $1-$2');
  if (/^no income/i.test(you.income || '')) f['Monthly Income'] = '$0 (no income)';
  else if (income != null) f['Monthly Income'] = deskRange_(you.income, income);
  var occT = deskClean_(kyc.occupation).replace(/[|]/g, ' ').slice(0, 45), jt = String(you['job type'] || '');
  if (/^(-|none|no|n\/a|na|nil)$/i.test(occT)) occT = '';
  f['Current Occupation'] = occT ? occT + (jt && !/not working/i.test(jt) ? ' (' + jt.toLowerCase() + ')' : '')
    : /not working|retired/i.test((you.employment || '') + ' ' + jt) ? (/retired/i.test(you.employment || '') ? 'Retired' : 'Not working') : '';
  if (!f['Current Occupation']) delete f['Current Occupation'];
  var ms = String(you.marital || '');
  if (/common/i.test(ms)) notes.push('Marital status: common-law. The Guardian Version 2.0 form has no common-law box, so no marital box is ticked; confirm it with the client at signing.');
  else if (ms) checks.push(/married/i.test(ms) ? 'CheckBox3' : /divorc/i.test(ms) ? 'CheckBox4' : /widow/i.test(ms) ? 'CheckBox6' : /separat/i.test(ms) ? 'CheckBox7' : 'CheckBox2');
  var emp = String(you.employment || '');
  if (emp) checks.push(/part/i.test(emp) ? 'CheckBox9' : /self/i.test(emp) ? 'CheckBox10' : /full|^employed/i.test(emp) ? 'CheckBox8' : 'CheckBox11');
  if (emp && !/part|self|full|^employed/i.test(emp)) f['Other'] = emp;
  /* other sources of income: one row from the page two questions (amount band and activity) */
  if (/^yes/i.test(kyc['other income'] || '')) { f['Monthly Amount'] = String(kyc['other amount'] || 'Amount not given').replace(/\$/g, ''); f['1'] = kyc['other activity'] || 'Not given'; }
  else if (/^(none|no)/i.test(kyc['other income'] || '')) { f['Monthly Amount'] = '0'; f['1'] = 'None'; }
  else if (!quick && ex['other inc'] && !/^none/i.test(ex['other inc'])) { f['1'] = ex['other inc']; missing.push('Other income: monthly amount'); }
  else if (!quick && /^none/i.test(ex['other inc'] || '')) { f['Monthly Amount'] = '0'; f['1'] = 'None'; }
  /* spouse and dependants, from the names and dates typed on page two, with the partner's taps */
  var sp = deskPeople_(b.advisor_ff_spouse, 1)[0], kidRows = deskPeople_(b.advisor_ff_kids, 4);
  if (sp) {
    f['Spouse'] = sp.name; f['Spouse-0'] = sp.dob || sp.typed;
    var psex = /^f/i.test(pa.sex || '') ? 'F' : /^m/i.test(pa.sex || '') ? 'M' : sp.sex;
    if (psex) checks.push(psex === 'M' ? 'CheckBox12' : 'CheckBox13');
    var pemp = String(pa.employment || '').replace(/^employed\s*/i, ''), pinc = String(pa.income || '');
    var band = /not working|retired/i.test(pemp) || /no income/i.test(pinc) ? 0 : /^\$8,000 to/i.test(pinc) ? 1 : /^\$(15|25|40|60),000/i.test(pinc) ? 2 : -1;
    if (band >= 0) checks.push('CheckBox' + (20 + band));
    f['Spouse-3'] = (pemp ? pemp.charAt(0).toUpperCase() + pemp.slice(1) : '') + (/^under \$8,000/i.test(pinc) ? ' (under $8,000)' : '');
    if (!sp.dob) notes.push('Spouse\'s date of birth "' + sp.typed + '" is not a real date: please correct it.');
  }
  kidRows.slice(0, 3).forEach(function (k, i) {
    var n = i + 1; f['Child ' + n] = k.name; f['Child ' + n + '-0'] = k.dob || k.typed; f['Child ' + n + '-3'] = 'Dependant';
    if (k.sex) checks.push('CheckBox' + (12 + 2 * n + (k.sex === 'F' ? 1 : 0)));
  });
  if (kidRows.length > 3) notes.push('More than 3 children were typed; the form has room for 3, so the rest are listed here: ' + kidRows.slice(3).map(function (k) { return k.name; }).join(', ') + '.');
  var pols = [b.advisor_ff_policies, b.advisor_ff_pol2, b.advisor_ff_pol3, b.advisor_ff_pol4].map(deskClean_).filter(function (p) { return p && p !== '-'; });
  /* Existing cover (27 Dec 2026): each policy comes as "Policy n: insurer, type, owner, individual or group, cover ..., premium/mo, status, keep or review". */
  var activeCover = 0, activeCI = 0, groupCover = 0, polNotes = [];
  if (pols.length && /^not sure/i.test(pols[0])) { f['Company'] = 'Not sure'; f['Type of Plan'] = 'Client not sure if they hold cover'; missing.push('Existing cover: the client was not sure, so none is counted; confirm what they hold'); }
  else if (!pols.length || /^none/i.test(pols[0])) { f['Company'] = 'None'; f['Type of Plan'] = 'No existing insurance or pension'; }
  else pols.slice(0, 5).forEach(function (p, i) {
    var sfx = i ? '-' + (i - 1) : '', parts = p.replace(/^policy\s*\d+:\s*/i, '').split(/,\s+/);
    var o = deskParse_(p);
    if (parts.length >= 5 && !/:/.test(parts[0])) o = { insurer: parts[0], type: parts[1], owner: parts[2], kind: parts[3],
      cover: String(parts[4] || '').replace(/^cover\s*/i, ''), premium: String(parts[5] || '').replace(/\/mo$/, ''), status: parts[6] || '', action: parts[7] || '' };
    f['Company' + sfx] = /^not given$/i.test(o.insurer || '') ? 'Not given (agent to confirm)' : (o.insurer || o.company || 'See notes');
    f['Type of Plan' + sfx] = (o.type || o.plan || p.slice(0, 45)) + (/group/i.test(o.kind || '') ? ' (group at work)' : '');
    var sa = deskVal_('cover', o.cover || o['sum assured'] || ''), active = !/lapsed|cancel|paid.?up/i.test(o.status || ''), own = !/partner|child/i.test(o.owner || 'Client');
    if (sa) f['Sum Assured' + sfx] = deskMoney_(sa);
    if (o.premium && !/paid by employer|not given/i.test(o.premium)) { f['Premium' + sfx] = o.premium; f['Mode' + sfx] = 'Monthly'; }
    else if (/paid by employer/i.test(o.premium || '')) { f['Premium' + sfx] = 'Employer'; f['Mode' + sfx] = 'Employer'; }
    if (sa && /not given/i.test(o.type || '')) polNotes.push('Existing cover of ' + deskMoney_(sa) + ' is the client\'s rough answer: counted as life cover, but the insurer, type and status are still to confirm.');
    if (!sa || !own) return;
    if (!active) { polNotes.push(o.type + ' with ' + o.insurer + ' is lapsed, so its ' + deskMoney_(sa) + ' is not counted: a review point.'); return; }
    if (/critical|illness/i.test(o.type || '')) activeCI += sa;
    else if (/mortgage|credit/i.test(o.type || '') && (insured || someInsured)) polNotes.push('Mortgage life of ' + deskMoney_(sa) + ' not counted again, as the loans are marked insured.');
    else if (/term|whole|universal|mortgage|funeral|life/i.test(o.type || '') && !/health|medical|pension|annuity/i.test(o.type || '')) {
      activeCover += sa; if (/group/i.test(o.kind || '')) groupCover += sa;
    }
  });
  if (groupCover) polNotes.push('Group cover of ' + deskMoney_(groupCover) + ' at work is counted, but it is lost on leaving the job.');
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
  } else missing.push('Assets (home, cash, investments)');
  /* PAGE 3, PLANS IN THE NEXT 12 MONTHS (28 Dec 2026): not a money figure, so every type of fact find answers it by tap. */
  var p12 = (/^(yes|no)/i.test(deskClean_(b.advisor_ff_p12)) ? deskClean_(b.advisor_ff_p12) : '') || (!quick && ex.plans ? (/^none/i.test(ex.plans) ? 'No' : 'Yes') : '');
  if (/^no/i.test(p12)) checks.push('CheckBox70');
  else if (/^yes/i.test(p12)) {
    checks.push('CheckBox71');
    var p12w = p12.replace(/^yes\s*:?\s*/i, '') || (ex.plans && !/^none/i.test(ex.plans) ? ex.plans : '');
    if (p12w) f['house 18'] = 'Expected in the next 12 months: ' + p12w + '. Advisor to add the details.';
    else missing.push('Details of the change expected in the next 12 months (page 3 remarks)');
  } else missing.push('Plans in the next 12 months that could change income or spending (page 3)');

  /* page 4: life */
  /* Life need, the desk assistant's method (27 Dec 2026): years by the youngest child, education, debts, the client's share of income. */
  var yk = String(kd.youngest || ''), years = hasKids ? (/under 5/i.test(yk) ? 18 : /^5/.test(yk) ? 14 : /^10/.test(yk) ? 9 : /^15/.test(yk) ? 5 : /over 18/i.test(yk) ? 3 : 14)
    : (hasPartner || /couple/i.test(you.household || '') ? 15 : 0);
  if (otherDeps) years += 3;
  var nKids = hasKids ? (+String(kd.children || '').match(/\d+/) || 1) : 0;
  var schoolKids = /over 18/i.test(yk) ? 0 : (/over 18/i.test(kd.eldest || '') ? Math.max(1, nKids - 1) : nKids);
  var edu = String(kd.education || ''), eduEach = /gate/i.test(edu) ? 105000 : /abroad/i.test(edu) ? 1280000 : 210000;
  var eduNeed = schoolKids * eduEach;
  var debtNeed = insured ? 0 : someInsured ? (mort + loans) / 2 : mort + loans;
  var incomeNeed = expenses ? expenses * 12 * years : 0;
  var household = debtNeed + incomeNeed + eduNeed;
  var pInc = hasPartner ? (/not working|no income/i.test((pa.employment || '') + ' ' + (pa.income || '')) ? 0 : deskVal_('money', pa.income)) : 0;
  var share = !hasPartner ? 1 : (income != null && pInc != null && income + pInc > 0 ? income / (income + pInc) : 0.5);
  var need = household * share + DESK_FINAL_EXPENSES;
  var gap = Math.max(0, need - activeCover), insNeed = Math.ceil(gap / 50000) * 50000;
  f['Text50'] = deskMoney_(debtNeed) + (insured ? ' (loans insured at death)' : someInsured ? ' (half, as some loans are insured)' : '');
  f['Text51'] = deskMoney_(incomeNeed) + (years ? ' (' + years + ' years of expenses)' : ' (no dependants)');
  f['Text52'] = eduNeed ? deskMoney_(eduNeed) + ' (' + schoolKids + ' x ' + deskMoney_(eduEach) + ')' : '$0';
  f['Text53'] = '$0'; f['Text54'] = deskMoney_(DESK_FINAL_EXPENSES) + ' final expenses';
  f['Text56'] = deskMoney_(need) + (share < 1 ? ' (' + Math.round(share * 100) + '% share of income)' : '');
  f['Text57'] = deskMoney_(activeCover); f['Text58'] = '$0 (not deducted)';
  f['Text109'] = deskMoney_(insNeed) + ' (rounded up)';
  if (hasKids && !kd.education) missing.push('Education plans for the children');

  /* page 4: retirement, income first */
  var retAge = ex.retage || (ageMid >= 56 && ageMid <= 60 ? 68 : 65), pct = (ex.retpct || 70) / 100;
  var spia = ageMid != null && (ageMid >= 61 || retAge - ageMid < 3);
  var yrs = ageMid != null && !spia ? retAge - ageMid : null, fund = 0, fundGap = 0, s5 = 0, s3 = 0;
  var rate = DESK_ANNUITY[(male ? 'M' : 'F') + (retAge >= 68 ? 68 : 65)];
  var retLines = [];
  if (income != null && yrs) {
    var factor = Math.pow(1.03, yrs), today = income * pct, atRet = today * factor;
    var less = (nisAmt || 0) + (penAmt || 0), gapInc = Math.max(0, atRet - less);
    fund = gapInc / rate * 1000; fundGap = Math.max(0, fund - (savAmt || 0));
    s5 = deskSaveFor_(fundGap, yrs, 0.05); s3 = deskSaveFor_(fundGap, yrs, 0.03);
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
    var tappedYes = [['NIS', ex.nis], ['work pension', ex.pension]].filter(function (x) { return /^yes/i.test(String(x[1] || '')); }).map(function (x) { return x[0]; });
    f['Text64'] = (lessTxt.length ? lessTxt.join(', ') : unsure.length ? 'Nothing taken off' : tappedYes.length ? tappedYes.join(' and ') + ': yes, amounts not asked, nothing taken off' : 'None recorded') + (unsure.length ? '; not sure: ' + unsure.join(', ') : '');
    f['Text65'] = deskMoney_(fundGap) + ': save ' + deskMoney_(s5) + ' a month at 5%';
    retLines.push('Retirement: ' + Math.round(pct * 100) + '% of ' + deskMoney_(income) + ' = ' + deskMoney_(today) + ' a month x ' + factor.toFixed(3) +
      ' (3% inflation, ' + yrs + ' years) = ' + deskMoney_(atRet) + ' a month at ' + retAge + '.' +
      (less ? ' Less NIS and pension of ' + deskMoney_(less) + ' a month.' : '') +
      ' Fund needed ' + deskMoney_(fund) + ' (Guardian single-life annuity, Sept 2024, ' + (male ? 'male' : 'female') + ' ' + (retAge >= 68 ? 68 : 65) + ', 10 years guaranteed).' +
      (savAmt ? ' Less savings of ' + deskMoney_(savAmt) + '.' : '') +
      ' Saving ' + deskMoney_(s5) + ' a month at 5% growth or ' + deskMoney_(s3) + ' at 3%. Illustration only, not a guaranteed pension.');
    if (unsure.length) retLines.push('Not sure about ' + unsure.join(' and ') + ', so nothing was taken off for ' + (unsure.length > 1 ? 'them' : 'it') + '.');
    if (retAge !== 65 && retAge !== 68) retLines.push('Annuity rate for age ' + (retAge >= 68 ? 68 : 65) + ' used; advisor to confirm the rate at ' + retAge + '.');
    if (!ex.retage) missing.push('Retirement age and income wanted (' + retAge + ' and 70% used)');
    if (nisAmt == null && penAmt == null) missing.push('NIS and work pension amounts');
  } else if (spia) retLines.push('Retirement: age ' + ageMid + (ex.retage ? ', retiring at ' + retAge : '') + ', so a single-premium annuity at retirement fits better than a monthly saving plan. No monthly saving is shown.');
  else missing.push('Income and age band for the retirement figures');

  /* page 4: future needs, in the client's priority order */
  var pri = String(money.priorities || '').split(/\s*,\s*/).filter(function (p, i, all) { return p && !/^nothing/i.test(p) && all.indexOf(p) === i; });
  /* Serious illness, the assistant's method: income x 12 x 10 (to 55), 7 (56 to 60), 5 (61 to 65), cap $10M, less active cover. */
  var ciYears = ageMid == null || ageMid <= 55 ? 10 : ageMid <= 60 ? 7 : ageMid <= 65 ? 5 : 0;
  var ciNeed = income && ciYears ? Math.max(0, Math.min(10000000, income * 12 * ciYears) - activeCI) : 0;
  var rows = [], seen = {}, add = function (r) { if (!seen[r[0]]) { seen[r[0]] = 1; rows.push(r); } };
  pri.forEach(function (p) {
    if (/family|home|protect/i.test(p)) add(['Life cover', 'Family and debts at death, less cover held', deskMoney_(insNeed), 'Now']);
    else if (/retire/i.test(p) && fund) add(['Retirement income', 'Fund needed at ' + retAge + ' for ' + Math.round(pct * 100) + '% of income, 3% inflation', deskMoney_(fundGap), yrs + ' years']);
    else if (/retire/i.test(p) && spia) add(['Retirement income', 'Annuity at retirement', 'Advisor to quote', 'At retirement']);
    else if (/illness|critical/i.test(p) && income && ciYears) add(['Serious illness', ciYears + ' years of income if diagnosed' + (activeCI ? ', less cover held' : ''), deskMoney_(ciNeed), 'Now']);
    else if (/educat/i.test(p)) add(['Education', schoolKids ? schoolKids + ' child' + (schoolKids > 1 ? 'ren' : '') + ' at ' + deskMoney_(eduEach) + ' each' : 'Children\'s education', eduNeed ? deskMoney_(eduNeed) : 'Advisor to confirm', 'Before university']);
    else if (/health/i.test(p)) add(['Health costs', 'Medical plan to compare', 'To compare', 'Now']);
    else if (/accident|income|disab/i.test(p) && income) add(['Loss of income', 'Up to 75% of income for up to 24 months (sickness or accident)', deskMoney_(income * 0.75) + ' a month', 'Now']);
    else if (/sav/i.test(p)) add(['Savings', 'Regular saving', 'Advisor to confirm', 'Ongoing']);
  });
  if (/^(none|under 3)/i.test(money['emergency fund'] || '') && expenses) add(['Emergency fund', '3 months of expenses', deskMoney_(expenses * 3), '12 months']);
  /* EVERY GAP for the manager page (27 Dec 2026): not only the client's priorities; a star marks the ones the client picked. */
  var star = function (re) { return pri.some(function (p) { return re.test(p); }) ? ' ★' : ''; }, gaps = [];
  if (insNeed > 0) gaps.push('Life cover' + star(/family|home|protect/i) + ': *' + deskMoney_(insNeed) + '* (family and debts at death, less cover held)');
  if (income && ciYears) gaps.push('Serious illness' + star(/illness|critical/i) + ': *' + deskMoney_(ciNeed) + '* (' + ciYears + ' years of income' + (activeCI ? ', less cover held' : '') + ')');
  if (income && (ageMid == null || ageMid <= 65)) gaps.push('Loss of income' + star(/accident|disab|loss of income|income protect|can.?t work/i) + ': *' + deskMoney_(income * 0.75) + ' a month* (75% of income, up to 24 months)');
  if (fund) gaps.push('Retirement income' + star(/retire/i) + ': *' + deskMoney_(fundGap) + '* (fund needed at ' + retAge + ' for ' + Math.round(pct * 100) + '% of income)');
  else if (spia) gaps.push('Retirement income' + star(/retire/i) + ': annuity at retirement, advisor to quote');
  if (eduNeed) gaps.push('Education' + star(/educat/i) + ': *' + deskMoney_(eduNeed) + '* (' + schoolKids + ' child' + (schoolKids > 1 ? 'ren' : '') + ')');
  if (/^(none|under 3)/i.test(money['emergency fund'] || '') && expenses) gaps.push('Emergency fund: *' + deskMoney_(expenses * 3) + '* (3 months of expenses)');
  if (pad) {
    rows = pri.map(function (p) { return [p, 'The need the client asked about', 'Not assessed (product advice only)', 'Now']; }); gaps = [];
    if (!rows.length) missing.push('The specific need the client came for (top priority)');
  }
  rows.slice(0, 6).forEach(function (r, i) { var s = i ? '-' + (i - 1) : ''; f['Need' + s] = r[0]; f['Description' + s] = r[1]; f['Value' + s] = r[2]; f['Timeframe' + s] = r[3]; });
  var med = kyc.medical || ex.medical || '';
  if (/^yes/i.test(med)) { f['Medical Condition'] = 'Yes: the advisor records the details in person'; missing.push('Medical condition and treatment details (in person)'); }
  else if (/^no\b/i.test(med)) f['Medical Condition'] = 'None declared';
  else if (/prefer/i.test(med)) missing.push('Medical question: the client preferred not to say on WhatsApp; ask in person');
  else missing.push('Medical question (ask in person)');

  /* PRODUCT ADVICE ONLY (28 Dec 2026, Ricky): the six pages stay; only the money figures on pages 3 and 4 are left out.
     Page two, the assets reason, the medical question, the need, the recommendation and the declarations are completed. */
  if (pad) {
    ['house 15', 'House 16', 'House 17', 'House 19', 'House 20', 'House 21', 'House 22', 'House 1', 'House 2', 'House 3', 'House 4', 'House 5', 'House 6',
     'House 7', 'House 8', 'House 9', 'House 10', 'House 11', 'House 12', 'Text50', 'Text51', 'Text52', 'Text53', 'Text54', 'Text55', 'Text56', 'Text57',
     'Text58', 'Text109', 'Text110', 'Text111', 'Text112', 'Text113', 'Text61', 'Text62', 'Text63', 'Text64', 'Text65'].forEach(function (k) { delete f[k]; });
    checks = checks.filter(function (k) { return !/^CheckBox7[2-6]$/.test(k); });
    f['house 18'] = (f['house 18'] ? f['house 18'] + ' ' : '') + PAD; checks.push('CheckBox75');
    f['House 23'] = 'The client chose to receive information relevant to a specific product or need only.';
    f['Text56'] = 'Not completed (product advice only)'; f['Text110'] = 'Not completed (product advice only)';
  }

  /* page 5: recommendations exactly as the advisor picked them */
  var recNo = 0;
  [b.advisor_rec1, b.advisor_rec2, b.advisor_rec3].forEach(function (r) {
    r = deskClean_(r); if (!r || r === '-') return;
    var o = deskParse_(r), s = recNo ? '-' + (recNo - 1) : '';
    var plan = [o.plan, o.cover, o.premium].filter(String).join(', ');
    f[recNo ? 'Priority-' + (recNo - 1) : 'Priority'] = String(recNo + 1);
    f[recNo ? 'Need-5-' + (recNo - 1) : 'Need-5'] = (o.need || '') + (o['for'] ? ' (' + o['for'].toLowerCase() + ')' : '');
    f['Advisors Recommendation' + s] = plan; f['Options Selected' + s] = plan; f['Reasons for Choice' + s] = o.reason || '';
    if (/pension|retire|annuity|life secure|lifestyle|tophat/i.test((o.need || '') + ' ' + (o.plan || ''))) {
      var pm = String(o.premium || ''), pv = +((pm.replace(/,/g, '').match(/\d+(?:\.\d+)?/) || [0])[0]);
      var annual = /annual|year/i.test(pm) ? pv : /quarter/i.test(pm) ? pv * 4 : /half|semi/i.test(pm) ? pv * 2 : pv * 12;
      var ded = Math.min(annual, 60000), room = income ? Math.max(0, income * 12 - 90000) : 0, save = Math.round(Math.min(ded, room) * 0.25);
      notes.push('Pension tax (estimate, current law): ' + deskMoney_(annual) + ' a year in, up to ' + deskMoney_(ded) + ' deductible (the $60,000 limit is shared with 70% of NIS; advisor confirms room), saving about ' +
        deskMoney_(save) + ' a year at 25%' + (save < ded * 0.25 ? ', less because only income above $7,500 a month is taxed' : '') + '.');
    }
    if (/critical|illness/i.test(o.need || '') && !/rejuvenator|critical/i.test(o.plan || '')) notes.push('Check before submitting: recommendation ' + (recNo + 1) + ' is for a ' + o.need.toLowerCase() + ' need, but the plan chosen is ' + o.plan + '.');
    recNo++;
  });
  if (deskClean_(b.advisor_rec4) && deskClean_(b.advisor_rec4) !== '-') notes.push('Recommendation 4: ' + deskClean_(b.advisor_rec4) + ' (the form has room for 3).');
  if (/^yes/i.test(money.replacing || '')) checks.push('CheckBox40'); else if (/^no\b/i.test(money.replacing || '')) checks.push('CheckBox41');
  else missing.push('Replacement: not asked yet (ask whether any policy is being replaced)');
  checks.push(pad ? 'Iwe wish to receive product advice only This optio' : 'Iwe wish to disclose all information requested in');

  if (pad) missing = missing.filter(function (x) { return !/^(Assets|NIS and work pension|Retirement age|Income and age band|Education plans)/.test(x); });
  missing = (dobOk ? [] : ['Date of birth']).concat(['Address', 'Beneficiaries'], missing);
  var who = [you.household, you.age ? 'age band ' + you.age : '', (you.sex || '').toLowerCase(), you.tobacco ? (/^no/i.test(you.tobacco) ? 'non-smoker' : 'smoker') : '', (you['job type'] || '').toLowerCase()].filter(String).join(', ');
  var lines = [
    'Draft from the Insurance Advisor Desk, from the advisor\'s tapped answers on ' + Utilities.formatDate(new Date(), DESK.TZ, 'd MMM yyyy') + ' (' + (pad ? 'product advice only' : quick ? 'quick review' : 'full fact find') + '). Ranges are as tapped; single figures (needs, surplus, retirement) use the middle of each range, for the advisor to confirm.',
    who + '. Income about ' + deskMoney_(income) + ' a month; expenses about ' + deskMoney_(expenses) + (budget ? '; budget ' + deskMoney_(budget) + ' a month' : '') + '.',
    'Life: debts to clear ' + deskMoney_(debtNeed) + (insured ? ' (loans insured at death)' : someInsured ? ' (half of ' + deskMoney_(mort + loans) + ', some insured)' : '') +
      ' + expenses ' + deskMoney_(expenses || 0) + ' x 12 x ' + years + ' years = ' + deskMoney_(incomeNeed) + (eduNeed ? ' + education ' + deskMoney_(eduNeed) : '') +
      ' = ' + deskMoney_(household) + (share < 1 ? ', client\'s share ' + Math.round(share * 100) + '% of household income = ' + deskMoney_(household * share) : '') +
      '; plus final expenses ' + deskMoney_(DESK_FINAL_EXPENSES) + ' = ' + deskMoney_(need) + ', less life cover held of ' + deskMoney_(activeCover) + ', rounded up to ' + deskMoney_(insNeed) + '.',
    income && ciYears ? 'Serious illness: ' + deskMoney_(income) + ' x 12 x ' + ciYears + ' years' + (activeCI ? ', less cover held of ' + deskMoney_(activeCI) : '') + ' = ' + deskMoney_(ciNeed) + ' (capped at $10,000,000 across all insurers).' : '',
    income ? 'Loss of income: up to 75% of ' + deskMoney_(income) + ' = ' + deskMoney_(income * 0.75) + ' a month for up to 24 months; a year off work costs ' + deskMoney_(income * 12) + '.' : ''
  ].concat(polNotes, retLines, notes, ['Premiums are as quoted by the advisor from Guardian and are subject to underwriting.']);
  if (pad) lines = [lines[0], 'Product advice only: the client chose to receive information relevant to a specific product or need only. The money figures on pages 3 and 4 are not completed. Page two, the assets reason, the medical question, the need, the recommendation and the declarations are.']
    .concat(polNotes, notes, ['Premiums are as quoted by the advisor from Guardian and are subject to underwriting.']);
  /* The Notes box on page 5 stays empty on every copy a client can receive: the workings go in the advisor-only addendum. */
  var addendum = ['# Client: ' + (client || 'not named'), 'Agent: ' + deskClean_(b.advisorName) + (agentCode ? ' (' + agentCode + ')' : ''), '',
    '# How the figures were worked out'].concat(lines.filter(String), ['', '# Still to collect before signing'], missing.map(function (x) { return '- ' + x; }));
  var summary = [
    client + ': ' + who + '.',
    pad ? 'Product advice only: no needs analysis figures.' : 'Income ' + deskMoney_(income) + ' a month, expenses ' + deskMoney_(expenses) + '.',
    pad ? '' : 'Life insurance need: ' + deskMoney_(insNeed) + '.',
    fund && !pad ? 'Retirement at ' + retAge + ': fund ' + deskMoney_(fundGap) + ', saving ' + deskMoney_(s5) + ' a month at 5%.' : '',
    recNo ? 'Recommended: ' + [f['Advisors Recommendation'], f['Advisors Recommendation-0'], f['Advisors Recommendation-1']].filter(Boolean).join('; ') + '.' : 'No recommendation picked yet.'
  ].concat(notes).filter(String).join('\n');
  return { fields: f, checks: checks, missing: missing, summary: summary, addendum: addendum, gaps: gaps, pageTwo: deskPageTwoGaps_(f, checks, b) };
}

/* ── FactFind360 "My drafts": the same fact find, saved as a website draft under the agent ─────────
   WHY (28 Dec 2026, Ricky): "it's not a replacement, it's an enhancement ... when they log into FactFind 360. They will see
   what they have done WhatsApp and what they have done on web." At the preview step the desk also writes the fact find into
   FactFind360's own drafts tab (ffDrafts), under the agent who did it, in the website's own fields, marked as coming from
   WhatsApp. The agent opens it under My drafts to check, sign and submit there. Off unless ADVISOR_DESK_SITE_DRAFTS is yes.
   RULE: a range tapped on WhatsApp never goes into a figure box. The box stays empty, so the website asks for the exact
   figure, and a line in deskNotes (agent-only) says what was tapped. Only figures the agent typed or picked exactly go in. */
var DESK_SITE = {
  NEED: [[/^income replacement/i, 'Income Replacement (Breadwinner) — Life'], [/^mortgage|^debt/i, 'Debt / Mortgage Protection — Life'],
    [/^final expenses/i, 'Final Expenses / Estate Creation — Life'], [/^critical illness|^serious illness/i, 'Critical Illness'],
    [/^health/i, 'Health / Medical Expenses'], [/^income if disabled|^accident|^income protection/i, 'Income Protection / Disability'],
    [/^family income/i, 'Family Income Protection'], [/^retirement|^pension/i, 'Retirement / Pension (registered)'],
    [/^education/i, 'Education Funding'], [/^savings/i, 'Savings / Wealth Accumulation']],
  GOAL: [[/^protect my family/i, 'Life Insurance / Family Protection'], [/^pay off my home/i, 'Mortgage Protection'],
    [/^children.?s education/i, 'Education Fund for Children'], [/^health costs/i, 'Health Insurance'],
    [/^serious illness/i, 'Critical Illness Cover'], [/^income if (disabled|i can.?t work)|^accident cover/i, 'Income Protection / Disability'],
    [/^retirement income/i, 'Retirement / Pension'], [/^savings/i, 'Investment / Wealth Building']],
  PLAN: [[/^flexi term to (65|75|80|85)\b/i, 'Flexi Term — to age $1 (convertible)'], [/^keyman/i, 'Keyman / Buy-Sell (Flexi Term or Econolife funded)'],
    [/^econolife (65|85)\b/i, 'Econolife $1 (Whole Life)'], [/^evolution\s*\+\s*investor/i, 'Liberator — Life Evolution w/ Investor (Saver)'],
    [/^(liberator\s*)?life evolution$/i, 'Liberator — Life Evolution (Universal Life)'], [/^reliance (15|20|25) year/i, 'Reliance Plan — $1 Year (Family Income Protection)'],
    [/^rejuvenator plus/i, 'Rejuvenator Plus (Critical Illness)'], [/^rejuvenator/i, 'Rejuvenator (Critical Illness)'],
    [/^pa\b|^personal accident|^praesidia/i, 'Praesidia (Personal Accident)'], [/^lifecare quantum/i, 'Lifecare Quantum'], [/^provisor/i, 'Provisor'],
    [/^global care plus/i, 'Global Care Plus (international health)'], [/^life secure/i, 'Life Secure (Registered Annuity / Pension)'],
    [/^lifestyle pension$/i, 'Lifestyle Pension Plan'], [/^lifestyle pens(ion|\.)? se$/i, 'Lifestyle Pension — Special Edition'],
    [/^lifestyle privilege/i, 'Lifestyle Privilege'], [/^tophat$/i, 'Tophat Executive Retirement Plan'], [/^tophat se$/i, 'Tophat — Special Edition'],
    [/^tophat elite/i, 'Tophat Elite'], [/^spia registered/i, 'SPIA — Single Premium Immediate Annuity (registered)'],
    [/^spia unregistered/i, 'SPIA — Single Premium Immediate Annuity (unregistered)'], [/^ipi tt/i, 'IPI — Individual Personal Investor (TT$)'],
    [/^ipi us/i, 'IPI — US$ Individual Personal Investor']],
  REASON: { 'closes the gap': 'Closes the gap between the cover the client needs and the cover they hold.', 'top priority': 'Meets the client\'s top priority.',
    'fits the budget': 'Fits the client\'s budget.', 'protects the home': 'Protects the family home.', 'income if disabled': 'Pays an income if the client cannot work.',
    'pays for education': 'Pays for the children\'s education.', 'builds retirement': 'Builds the client\'s retirement income.', 'builds savings': 'Builds the client\'s savings.',
    'replaces lapsed plan': 'Replaces a plan that has lapsed.', 'tax relief': 'Gives the client tax relief on the contributions.' },
  INSURER: { 'guardian life': 'Guardian Life', sagicor: 'Sagicor', maritime: 'Maritime', 'tatil life': 'Tatil Life', beacon: 'Beacon',
    'pan-american': 'Pan-American (PALIG)', 'colonial (clico)': 'Colonial Fire (CLICO)' },
  OTHER_INC: [[/^rental/i, 'Rental property'], [/^business/i, 'Business / Self-employment'], [/^invest/i, 'Investments / Dividends'],
    [/^pension/i, 'Pension / Annuity'], [/^commission/i, 'Commission / Freelance'], [/^other/i, 'Other']],
  ASSET_REASON: 'Client asked for advice on one product or need only',          // the page's ADV_ASSET_REASON, word for word
  MAX_JSON: 49000
};
function deskSiteMap_(list, t) {
  t = deskClean_(t); var hit = '';
  list.some(function (r) { var m = t.match(r[0]); if (m) { hit = r[1].replace(/\$(\d)/g, function (a, n) { return m[+n] || ''; }); return true; } return false; });
  return hit;
}
function deskSiteIsRange_(t) { return /\bto\b|under|or more|over|less than|\d\s*[kKmM]\b/i.test(String(t || '')); }
function deskSiteExact_(t) {                       // a typed or picked single figure ("$500,000", "845.50") as plain digits, else ''
  t = deskClean_(t).replace(/^\$\s*/, '');
  if (!t || deskSiteIsRange_(t) || !/^\d[\d,]*(\.\d{1,2})?$/.test(t)) return '';
  return t.replace(/,/g, '');
}
function deskSiteIso_(ddmmyyyy) { var d = deskDate_(ddmmyyyy); return d ? d.slice(6) + '-' + d.slice(3, 5) + '-' + d.slice(0, 2) : ''; }
function deskSiteMode_(t) {
  t = String(t || '');
  return /semi|half/i.test(t) ? 'Semi-Annual' : /quarter/i.test(t) ? 'Quarterly' : /annual|year/i.test(t) ? 'Annual' : /month/i.test(t) ? 'Monthly' : '';
}

/* The desk's answers b as FactFind360 website fields. agent: { code, name, email }. */
function deskSiteDraft_(b, agent) {
  agent = agent || {};
  var s = {}, dn = [], notes = [];
  var you = deskParse_(b.advisor_ff_you), money = deskParse_(b.advisor_ff_money), kyc = deskParse_(b.advisor_ff_kyc);
  var pa = deskParse_(b.advisor_ff_partner), kd = deskParse_(b.advisor_ff_children);
  var exRaw = deskClean_(b.advisor_ff_extras), ex = /not asked/i.test(exRaw) ? {} : deskParse_(exRaw);
  var mode = deskClean_(b.advisor_ff_mode), pad = /product advice/i.test(mode), quick = !pad && !/full/i.test(mode);
  var none = function (t) { return /^\s*(-|none|no|not asked.*)?\s*$/i.test(String(t == null ? '' : t)); };
  var band = function (label, t, ask) { t = deskClean_(t); if (t && !none(t) && !/^(not sure|prefer)/i.test(t)) dn.push(label + ': ' + t + ' (range from WhatsApp): ' + ask); };
  var hh = deskClean_(b.advisor_ff_hh) || deskClean_(you.household);
  if (/^just me/i.test(hh)) hh = 'Single';

  /* Section 1 */
  var client = deskClean_(b.advisor_client_name).slice(0, 120);
  s.appType = pad ? 'advice' : 'full';
  s.ffScope = /couple|partner|parent|child|family/i.test(hh) ? 'Family' : 'Individual';
  s.clientName = client; s.fullName = client;
  s.interviewDate = Utilities.formatDate(new Date(), DESK.TZ, 'yyyy-MM-dd');
  s.advisorName = deskClean_(agent.name); s.agentCode = deskClean_(agent.code).toUpperCase(); s.agentEmail = deskClean_(agent.email);

  /* Section 2: Know Your Client */
  var em = deskClean_(b.advisor_client_email);
  if (/@/.test(em)) s.email = em.slice(0, 120);
  else if (/^(none|no email|no e-?mail|n\/a)$/i.test(em)) s.p2NoEmail = 'Yes';
  var ph = deskPhone_(b.advisor_client_phone);
  if (ph) s.phone = ph.replace(/^\+1868(\d{3})(\d{4})$/, '(868) $1-$2');
  var dob = deskSiteIso_(b.advisor_client_dob);
  if (dob) s.dob = dob; else band('Age group', you.age, 'enter the date of birth.');
  var ms = String(you.marital || '');
  s.maritalStatus = /common/i.test(ms) ? 'Common-Law' : /married/i.test(ms) ? 'Married' : /divorc/i.test(ms) ? 'Divorced' : /widow/i.test(ms) ? 'Widowed'
    : /separat/i.test(ms) ? 'Separated' : /single/i.test(ms) ? 'Single' : '';
  var emp = String(you.employment || '');
  s.empStatus = /part/i.test(emp) ? 'Part-time' : /self|business/i.test(emp) ? 'Self-Employed' : /full/i.test(emp) ? 'Full-time' : emp ? 'Other' : '';
  if (/business owner/i.test(emp)) s.ownsBusiness = 'Yes';
  var occ = deskClean_(kyc.occupation).replace(/[|]/g, ' ').slice(0, 60);
  if (/^(-|none|no|n\/a|na|nil)$/i.test(occ)) occ = '';
  s.occupation = occ || (/retired/i.test(emp) ? 'Retired' : /not working/i.test(emp) ? 'Not working' : '');
  if (!s.occupation && you['job type']) dn.push('Job type picked on WhatsApp: ' + you['job type'] + '. Enter the job title.');
  if (/^no income/i.test(you.income || '')) s.monthlyIncome = '0';
  else if (deskSiteExact_(you.income)) s.monthlyIncome = deskSiteExact_(you.income);
  else band('Monthly income', you.income, 'enter the exact figure.');
  if (you.tobacco) dn.push('Tobacco or nicotine in the last 12 months: ' + you.tobacco + ' (from WhatsApp).');
  /* other income: page two's taps, or the full fact find's extras */
  var oi = String(kyc['other income'] || ''), oiw = kyc['other activity'] || '', oia = kyc['other amount'] || '';
  if (!oi && ex['other inc']) { oi = /^none/i.test(ex['other inc']) ? 'None' : 'Yes'; oiw = /^none/i.test(ex['other inc']) ? '' : ex['other inc']; }
  if (/^(none|no)\b/i.test(oi)) s.otherInc1Src = 'None';
  else if (/^yes/i.test(oi)) {
    s.otherInc1Type = deskSiteMap_(DESK_SITE.OTHER_INC, oiw);
    s.otherInc1Src = deskClean_(oiw).slice(0, 60) || '';
    if (deskSiteExact_(oia)) s.otherInc1Amt = deskSiteExact_(oia);
    else if (oia) band('Other income' + (oiw ? ' (' + oiw.toLowerCase() + ')' : ''), oia + ' a month', 'enter the exact monthly amount.');
    else dn.push('Other income' + (oiw ? ' (' + oiw.toLowerCase() + ')' : '') + ': amount not asked on WhatsApp. Enter the monthly amount.');
  }

  /* Section 3: spouse and dependants */
  var sp = deskPeople_(b.advisor_ff_spouse, 1)[0], kids = deskPeople_(b.advisor_ff_kids, 4);
  if (sp) {
    s.spouseName = sp.name; s.spouseDob = deskSiteIso_(sp.typed);
    if (!s.spouseDob) dn.push('Spouse\'s date of birth was typed as "' + sp.typed + '", which is not a real date: enter it.');
    s.spouseGender = /^f/i.test(pa.sex || '') ? 'F' : /^m/i.test(pa.sex || '') ? 'M' : sp.sex;
    var pe = String(pa.employment || '');
    s.spouseEmpStatus = /part/i.test(pe) ? 'Part-time' : /self|business/i.test(pe) ? 'Self-Employed' : /full/i.test(pe) ? 'Full-time'
      : /not working|retired/i.test(pe) ? 'Not Employed' : '';
    if (/^no income/i.test(pa.income || '')) s.spouseMonthlyIncome = '0';
    else band('Spouse\'s monthly income', pa.income, 'enter the exact figure.');
    if (pa['job type'] && !/not working/i.test(pa['job type'])) dn.push('Spouse\'s job type picked on WhatsApp: ' + pa['job type'] + '.');
    if (pa.tobacco) dn.push('Spouse: tobacco or nicotine in the last 12 months: ' + pa.tobacco + ' (from WhatsApp).');
  }
  kids.slice(0, 3).forEach(function (k, i) {
    var n = i + 1; s['child' + n + 'Name'] = k.name; s['child' + n + 'Dob'] = deskSiteIso_(k.typed); if (k.sex) s['child' + n + 'Gender'] = k.sex;
    if (!s['child' + n + 'Dob']) dn.push('Child ' + n + '\'s date of birth was typed as "' + k.typed + '", which is not a real date: enter it.');
  });
  if (kids.length > 3) dn.push('More children were typed than the form holds (3): ' + kids.slice(3).map(function (k) { return k.name; }).join(', ') + '.');
  var edu = String(kd.education || '');
  if (/gate/i.test(edu)) s.eduTier = 'local_gate'; else if (/self/i.test(edu)) s.eduTier = 'local_self'; else if (/abroad/i.test(edu)) s.eduTier = 'abroad';
  var od = String(kd['other dependants'] || '');
  if (od && !/^(no|none)/i.test(od)) {
    s.dep1Rel = /parent/i.test(od) && !/grand/i.test(od) ? 'Parent' : /grand/i.test(od) ? 'Grandparent' : /sibling/i.test(od) ? 'Sibling' : 'Other';
    dn.push('Other dependant from WhatsApp: ' + od + '. Enter their name, age and gender.');
  }
  if (!sp && !kids.length && /^single$/i.test(hh) && !s.dep1Rel) s.p2NoFamily = 'Yes';

  /* Section 4: existing insurance, up to 4 policies */
  var pols = [b.advisor_ff_policies, b.advisor_ff_pol2, b.advisor_ff_pol3, b.advisor_ff_pol4].map(deskClean_).filter(function (p) { return p && p !== '-'; });
  if (!pols.length || /^none/i.test(pols[0])) s.ins1Co = 'NONE';
  else if (/^not sure/i.test(pols[0])) dn.push('Existing insurance: the client was not sure whether they hold any cover. Confirm it, or tap No existing insurance.');
  else pols.slice(0, 4).forEach(function (p, i) {
    var n = i + 1, parts = p.replace(/^policy\s*\d+:\s*/i, '').split(/,\s+/), o = {};
    if (parts.length >= 5) o = { insurer: parts[0], type: parts[1], owner: parts[2], kind: parts[3], cover: String(parts[4] || '').replace(/^cover\s*/i, ''),
      premium: String(parts[5] || '').replace(/\/mo$/, ''), status: parts[6] || '', action: parts[7] || '' };
    else o = { type: p.slice(0, 60) };
    var what = 'Policy ' + n + (o.insurer && !/not given/i.test(o.insurer) ? ' (' + o.insurer + (o.type && !/not given/i.test(o.type) ? ', ' + o.type.toLowerCase() : '') + ')' : '');
    var co = DESK_SITE.INSURER[String(o.insurer || '').toLowerCase()] || '';
    if (co) s['ins' + n + 'Co'] = co;
    else dn.push(what + ': insurer ' + (/^other$/i.test(o.insurer || '') ? 'was "Other" on WhatsApp' : 'not given') + '. Pick the company.');
    var own = String(o.owner || '');
    s['ins' + n + 'Owner'] = /spouse|partner/i.test(own) ? 'Spouse' : /joint/i.test(own) ? 'Joint' : /child/i.test(own) ? 'Child' : /client/i.test(own) ? 'Client' : '';
    if (o.type && !/not given/i.test(o.type)) s['ins' + n + 'Type'] = (o.type.replace(/\s*\(type not given\)/i, '') + (/group/i.test(o.kind || '') ? ' (group at work)' : '')).slice(0, 60);
    else dn.push(what + ': type of plan not given. Enter it.');
    var sum = deskSiteExact_(o.cover);
    if (sum) s['ins' + n + 'Sum'] = sum;
    else if (o.cover && !/not applicable|not given/i.test(o.cover)) band(what + ' sum assured', o.cover, 'enter the exact sum assured.');
    if (/paid by employer/i.test(o.premium || '')) { s['ins' + n + 'Prem'] = '0'; s['ins' + n + 'Mode'] = 'Monthly'; dn.push(what + ': premium paid by the employer.'); }
    else if (deskSiteExact_(o.premium)) { s['ins' + n + 'Prem'] = deskSiteExact_(o.premium); s['ins' + n + 'Mode'] = 'Monthly'; }
    else if (o.premium && !/not given/i.test(o.premium)) band(what + ' premium', o.premium + ' a month', 'enter the exact premium and how it is paid.');
    var st = String(o.status || '');
    s['ins' + n + 'Status'] = /^active/i.test(st) ? 'Active' : /lapsed/i.test(st) ? 'Lapsed' : /paid.?up/i.test(st) ? 'Paid-Up' : '';
    if (!s['ins' + n + 'Status'] && st && !/not given/i.test(st)) dn.push(what + ': status "' + st + '" on WhatsApp. Confirm it.');
    if (/review/i.test(o.action || '')) dn.push(what + ': the client wants to review it. A replacement is compared in writing first.');
  });
  if (pols.length > 4) dn.push('More than 4 policies were recorded; the form holds 4.');

  /* Sections 5 and 6: money, budget and assets (ranges stay out of the boxes) */
  if (!pad) {
    band('Monthly household expenses', money.expenses, 'enter the exact figure.');
    band('Mortgage balance', money.mortgage, 'enter the exact balance.');
    band('Other loans', money['other loans'], 'enter each loan\'s exact balance.');
    if (money['loans insured'] && !/^no loans/i.test(money['loans insured'])) dn.push('Loans paid off by insurance at death: ' + money['loans insured'] + ' (from WhatsApp).');
    band('Budget for protection and savings', /^\$|under|or more/i.test(money.budget || '') ? money.budget + ' a month' : '', 'enter the exact yearly amount and its source.');
    if (money['emergency fund']) dn.push('Emergency fund: ' + money['emergency fund'] + ' of expenses (from WhatsApp).');
  }
  var p12 = /^(yes|no)\b/i.test(deskClean_(b.advisor_ff_p12)) ? deskClean_(b.advisor_ff_p12) : '', plans = String(ex.plans || '');
  if (/^no\b/i.test(p12) || (!/^yes/i.test(p12) && /^none/i.test(plans))) s.futureFactors = 'No';
  else if (/^yes/i.test(p12) || (plans && !/^none/i.test(plans))) {
    var what12 = p12.replace(/^yes\s*:?\s*/i, '') || plans;
    s.futureFactors = 'Yes';
    s.futureFactorsRemarks = 'Expected in the next 12 months: ' + (what12 ? what12.charAt(0).toLowerCase() + what12.slice(1) : 'a change') + '.';
    dn.push('Next 12 months: ' + (what12 || 'a change') + ' expected. Add the details in the remarks.');
  }
  if (pad) { s.includeAssets = 'No'; s.excludeAssetsReason = DESK_SITE.ASSET_REASON; }
  else if (!quick && exRaw && !/not asked/i.test(exRaw)) {
    s.includeAssets = 'Yes';
    var home = exRaw.match(/Home:\s*(.+?),\s*value\s*([^|]+)/i);
    if (home) { dn.push('Home: ' + home[1].trim() + '.'); band('Property value', home[2].trim(), 'enter each property\'s value.'); }
    band('Cash and savings', ex.cash, 'enter the exact amounts.');
    band('Investments', ex.invest, 'enter the exact amounts.');
  } else dn.push('Assets and liabilities were not asked on WhatsApp (quick review). Answer Yes or No and add them.');

  /* Section 8: retirement (full fact find) */
  var ret = exRaw.match(/Retire at\s*(\d+)\s*on\s*(\d+)\s*%/i);
  if (ret && !pad) {
    s.retPctIncome = ret[2];
    if (dob) { var age = Math.floor((Date.now() - new Date(dob + 'T12:00:00Z').getTime()) / 31557600000); if (+ret[1] > age) s.retYears = String(+ret[1] - age); }
    dn.push('Retirement age wanted: ' + ret[1] + '.');
  }
  if (!pad) {
    band('NIS pension', b.advisor_ff_nis_amt ? b.advisor_ff_nis_amt + ' a month' : '', 'enter the NIS pension estimate.');
    band('Work pension', b.advisor_ff_pension_amt ? b.advisor_ff_pension_amt + ' a month' : '', 'enter the exact amount.');
    band('Retirement savings', b.advisor_ff_ret_savings, 'enter the exact amount.');
  }

  /* Section 9: future needs in the client's order, and the medical question */
  var pri = String(money.priorities || '').split(/\s*,\s*/).filter(function (p, i, all) { return p && !/^(no second|nothing)/i.test(p) && all.indexOf(p) === i; }).slice(0, 5);
  var goals = [];
  pri.forEach(function (p) { var g = deskSiteMap_(DESK_SITE.GOAL, p); if (g && goals.indexOf(g) < 0 && goals.length < 4) goals.push(g); });
  goals.forEach(function (g, i) { s['goal' + (i + 1) + 'Need'] = g; s['goal' + (i + 1) + 'Desc'] = i ? 'Client\'s priority ' + (i + 1) : 'Client\'s top priority'; });
  if (goals.length) dn.push('Future needs: pick the timeframe for each (not asked on WhatsApp).');
  if (pad) {
    s.adviceClientName = client; if (s.phone) s.adviceClientPhone = s.phone; if (s.email) s.adviceClientEmail = s.email;
    s.adviceClientNeed = pri.map(function (p, i) { return (i + 1) + '. ' + p; }).join('; ');
  }
  var med = String(kyc.medical || ex.medical || '');
  if (/^no\b/i.test(med)) s.medical = 'No';
  else if (/^yes/i.test(med)) { s.medical = 'Yes'; dn.push('Medical: Yes on WhatsApp. Record the person, condition and treatment in person.'); }
  else dn.push('Medical question: ' + (/prefer/i.test(med) ? 'the client preferred not to say on WhatsApp' : 'not asked on WhatsApp') + '. Ask in person.');

  /* Section 10: recommendations, exactly as the agent picked them; the client's decision stays blank */
  var recN = 0;
  [b.advisor_rec1, b.advisor_rec2, b.advisor_rec3, b.advisor_rec4, b.advisor_rec5, b.advisor_rec6].forEach(function (r) {
    r = deskClean_(r); if (!r || r === '-' || recN >= 6) return;
    var o = deskParse_(r), plan = String(o.plan || '').replace(/\s*\([^)]*\)\s*$/, '').trim();
    if (!plan || plan === '-') return;
    var n = ++recN, site = deskSiteMap_(DESK_SITE.PLAN, plan) || plan;
    var why = DESK_SITE.REASON[String(o.reason || '').toLowerCase()] || deskClean_(o.reason);
    s['rec' + n + 'Pri'] = String(n);
    s['rec' + n + 'Need'] = deskSiteMap_(DESK_SITE.NEED, o.need) || deskClean_(o.need);
    var wh = String(o['for'] || '');
    s['rec' + n + 'Who'] = /spouse|partner/i.test(wh) ? 'Spouse' : /joint/i.test(wh) ? 'Joint' : /child/i.test(wh) ? 'Child' : 'Client';
    s['rec' + n + 'Rec'] = site;
    var amt = deskSiteExact_(o.cover), pm = deskClean_(o.premium), pv = deskSiteExact_(pm.replace(/\s*(monthly|quarterly|semi-annual(ly)?|half-yearly|annual(ly)?|yearly)\s*$/i, ''));
    if (amt) s['rec' + n + 'Amt'] = amt;
    else if (o.cover && !/not applicable/i.test(o.cover)) band('Recommendation ' + n + ' (' + plan + ') cover', o.cover, 'enter the exact sum assured.');
    if (pv) { s['rec' + n + 'Prem'] = pv; s['rec' + n + 'Mode'] = deskSiteMode_(pm) || 'Monthly'; }
    else if (pm && /\d/.test(pm)) dn.push('Recommendation ' + n + ' (' + plan + ') premium "' + pm + '" is not an exact quote: enter Guardian\'s premium.');
    else dn.push('Recommendation ' + n + ' (' + plan + '): enter Guardian\'s premium.');
    if (why) s['rec' + n + 'Reason'] = why;
    s['dec' + n + 'Plan'] = site; if (amt) s['dec' + n + 'Amt'] = amt; if (pv) s['dec' + n + 'Prem'] = pv;
    if (site === plan) dn.push('Recommendation ' + n + ': "' + plan + '" is not on the website\'s plan list. Check the plan name.');
    notes.push(site + (/^pa\b/i.test(plan) ? ' (' + plan + ')' : '') + ': ' + (why || 'reason to add.'));
  });
  if (recN) dn.push('Client\'s decision on each recommendation: left for the client.');
  var rp = String(money.replacing || '');
  if (/^yes/i.test(rp)) s.replaceCover = 'Yes'; else if (/^no\b/i.test(rp)) s.replaceCover = 'No';
  else dn.push('Replacement question: ' + (/not sure/i.test(rp) ? 'the client was not sure' : 'not asked') + '. Ask whether any policy is being replaced.');
  if (notes.length) s.notes = notes.join('\n');

  /* how far along it is, on the questions the website checks first */
  var done = [s.fullName, s.dob, s.maritalStatus, s.email || s.p2NoEmail, s.phone, s.empStatus, s.occupation, s.monthlyIncome,
    s.otherInc1Src && (s.otherInc1Src === 'None' || s.otherInc1Amt), s.p2NoFamily || s.spouseName || s.child1Name, s.ins1Co || s.ins1Type,
    s.includeAssets, s.goal1Need, s.medical, s.rec1Rec, s.replaceCover];
  var progress = Math.round(done.filter(function (x) { return !!x; }).length / done.length * 100) / 100;
  Object.keys(s).forEach(function (k) { if (s[k] === '' || s[k] == null) delete s[k]; });
  return { state: s, notes: dn, client: client, progress: progress };
}

/* Who the website draft belongs to: an agent the front desk recognised by WhatsApp number, or, in the test chat, Ricky. */
function deskSiteAgent_(b, live) {
  var code = deskClean_(b.advisorCode).toUpperCase();
  if (b.agentStage === 'yes' && /^[A-Z]\d{4,6}$/.test(code)) return { code: code, name: deskClean_(b.advisorName), email: deskClean_(b.advisorEmail) };
  if (!live && deskTesters_().indexOf(deskClean_(b.contactId)) > -1) return { code: DESK_AGENTS['ricky rampersad'].code, name: 'Ricky Rampersad', email: DESK.TEST_TO, test: true };
  return null;
}

/* Write or update the agent's FactFind360 draft (ffDrafts row: id, agent code, agent email, client, progress, created, updated,
   payload JSON). Only ever the row this case made, and only while it is still that agent's. If the agent has saved it from the
   website since, it is left alone and a new draft is made, so nothing they typed there is overwritten. held: the caller already
   holds the script lock (the webhook does). Returns the draft id, or null. */
function deskSaveSiteDraft_(c, b, agent, held) {
  var lock = null;
  try {
    var sheet = typeof rrbDraftSheet_ === 'function' ? rrbDraftSheet_() : null;
    if (!sheet || !c || !agent || !/^[A-Z]\d{4,6}$/i.test(String(agent.code || ''))) return null;
    if (!held) { lock = LockService.getScriptLock(); if (!lock.tryLock(10000)) { lock = null; return null; } }
    var d = deskSiteDraft_(b, agent), code = String(agent.code).toUpperCase(), now = new Date().toISOString();
    var p = {}; Object.keys(d.state).forEach(function (k) { p[k] = d.state[k]; });
    p.status = 'draft'; p.agentCode = code; p.agentEmail = deskClean_(agent.email); p.advisorName = deskClean_(agent.name);
    p.waSource = 'whatsapp'; p.deskSource = 'Insurance Advisor Desk' + (agent.test ? ' (TEST)' : '');
    p.deskNotes = d.notes.join('\n'); p.lastUpdated = now;
    var json = JSON.stringify(p);
    if (json.length > DESK_SITE.MAX_JSON) { p.deskNotes = String(p.deskNotes).slice(0, Math.max(0, p.deskNotes.length - (json.length - DESK_SITE.MAX_JSON) - 20)); json = JSON.stringify(p); }
    if (json.length > DESK_SITE.MAX_JSON) return null;
    var label = (agent.test ? 'TEST – ' : '') + (d.client || 'Client not named');
    var rows = sheet.getDataRange().getValues(), at = -1, created = now;
    var when = function (v) { var t = v instanceof Date ? v.getTime() : Date.parse(String(v || '')); return isNaN(t) ? 0 : t; };
    if (c.siteDraftId) {
      for (var i = 1; i < rows.length; i++) {
        if (String(rows[i][0]) !== String(c.siteDraftId)) continue;
        if (String(rows[i][1]).trim().toUpperCase() !== code) break;               // another agent's row: never touched
        if (Math.abs(when(rows[i][6]) - when(c.siteDraftSaved)) > 2000) break;      // saved from the website since: keep their work
        at = i; created = rows[i][5] instanceof Date ? rows[i][5].toISOString() : String(rows[i][5] || now); break;
      }
    }
    var id = at > 0 ? String(c.siteDraftId) : Utilities.getUuid();
    var row = [id, code, deskClean_(agent.email), label, Math.round((+d.progress || 0) * 100) + '%', created, now, json];   // the website writes "45%"
    if (at > 0) sheet.getRange(at + 1, 1, 1, row.length).setValues([row]); else sheet.appendRow(row);
    c.siteDraftId = id; c.siteDraftSaved = now; deskSaveCase_(c);
    return id;
  } catch (e) {
    Logger.log('deskSaveSiteDraft_: %s', e && e.stack || e);
    return null;
  } finally { if (lock) { try { lock.releaseLock(); } catch (x) {} } }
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

/* SPEED (27 Dec 2026): several files made at the same time. Each job is { data, via, blob }: a blob job collects the file
   (for an email), a chat job asks the site for its ready copy (for WhatsApp). Every job has its own one-time address. */
function deskPdfMany_(c, jobs) {
  var reqs = jobs.map(function (j) {
    j.url = deskPdfUrl_(deskToken_(c, j.via, j.data), c, j.data);
    return { url: j.url, method: j.blob ? 'get' : 'post', muteHttpExceptions: true, followRedirects: true };
  });
  var res = UrlFetchApp.fetchAll(reqs);
  return jobs.map(function (j, i) {
    var r = res[i], code = r.getResponseCode(), out = { url: j.url, ok: code === 200, blob: null };
    if (j.blob) {
      var h = r.getHeaders() || {}, type = String(h['Content-Type'] || h['content-type'] || '');
      if (code === 200 && type.indexOf('pdf') > -1) out.blob = r.getBlob().setName(j.data.tag + j.data.name);
      else Logger.log('desk-pdf %s: %s', j.via, code);
    } else if (code !== 200) Logger.log('desk-pdf ready copy %s: %s', j.via, code);
    return out;
  });
}
function deskSendPdfUrl_(contactId, url) {
  for (var i = 0; i < 2; i++) {
    var r = deskRio_('post', '/contact/id:' + encodeURIComponent(contactId) + '/message',
      { message: { type: 'attachment', attachment: { type: 'file', url: url } } });
    if (r && (r.messageId || r.id)) return true;
    Utilities.sleep(3000);
  }
  return false;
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
    var fg = deskPdfMany_(c, [{ data: fin, via: 'advisor chat final' }, { data: fin, via: 'advisor email final', blob: true }]);
    ok = deskSendPdfUrl_(c.advisorContact, fg[0].url);          // the chat copy first: the agent sees it a few seconds sooner
    var pdf = fg[1].blob;
    if (to && pdf) MailApp.sendEmail({ to: to, subject: (live ? '' : 'TEST ') + 'Approved: fact find for DocuSign, ' + c.client,
      htmlBody: '<p>' + deskEsc_(c.client) + ' approved version ' + c.version + ', and your direct manager approved it. The typed Guardian fact find for DocuSign is attached, with no draft marks.</p>' +
        '<p>Send this one form to ' + deskEsc_(c.client) + ' through DocuSign. If anything changes now, it needs a fresh approval.</p><p>Insurance Advisor Desk<br>Ricky Rampersad Branch</p>',
      attachments: [pdf], name: 'Insurance Advisor Desk' });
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
/* The code in the client's own newest incoming messages (last 10), newest first; null when there is none. */
function deskFfCodeFromChat_(contactId) {
  var r = null;
  try { r = deskRio_('get', '/contact/id:' + encodeURIComponent(contactId) + '/message/list?limit=10'); } catch (x) { r = null; }
  var items = (r && r.items) || [];
  for (var i = 0; i < items.length; i++) {
    var it = items[i] || {};
    if (it.traffic !== 'incoming' || !it.message || it.message.type !== 'text') continue;
    var m = String(it.message.text || '').toUpperCase().match(/FF-[A-Z2-9]{5}/);
    if (m) return m;
  }
  return null;
}
/* Workflows branch on this contact field, not on the web call's answer, which respond.io does not read back from this script. */
function deskFfStatus_(contactId, status, agentName) {
  var f = [{ name: 'advisor_ff_status', value: status }];
  if (agentName != null) f.push({ name: 'advisor_ff_agent', value: String(agentName).slice(0, 100) });
  try { deskRio_('put', '/contact/id:' + encodeURIComponent(contactId), { custom_fields: f }); } catch (x) {}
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
  if (note && !/^(-|none|no)$/i.test(note)) out.push('', '💬 *From ' + (c.advisorName || 'your agent') + '*', note.slice(0, 400));
  else if (!moved.length) out.push('', '💬 ' + (c.advisorName || 'Your agent') + ' will explain why nothing changed.');
  return out.join('\n').slice(0, 1200);
}

function deskClientSummary_(b) {
  var you = deskParse_(b.advisor_ff_you), money = deskParse_(b.advisor_ff_money);
  if (/^just me/i.test(you.household || '')) you.household = 'Single'; else if (/partner/i.test(you.household || '')) you.household = 'Couple';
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
function deskStage_() { return deskProp_('ADVISOR_DESK_STAGE').toLowerCase(); }
var DESK_AGENT_STAGE_ACTIONS = ['preview', 'edit_open', 'edit_item', 'parse_priorities', 'bar'];
var DESK_AGENT_STAGE_SAY = ['send_whatsapp', 'send_email', 'send_client', 'agent_approved', 'client_link', 'check_phone'];
var DESK_NOT_OPEN_YET = '📝 *Submit to client* is not open on WhatsApp yet.\n\nPlease take this fact find to your client\'s approval, your manager\'s check and DocuSign the way you do today. The form above is marked DRAFT, so it cannot be signed as it is.\n\nSay *preview* to see it again, or *edit* to change an answer.';
var DESK_AGENT_SHEET = '1IdKIL-M3wj9IU1hdV-yUqQWJPMb5CdBG2v30i3k85lQ';   // Service Questionnaires: HELP868 Agents and Agent Skill Bank tabs
/* The agent writing from this WhatsApp number, or null. Active on the front desk's list AND on DESK_AGENTS AND active in the
   Agent Skill Bank (which gives the branch's own e-mail for them). Kept 10 minutes. */
function deskAgentByPhone_(phone) {
  var d = String(phone || '').replace(/\D/g, ''); d = d.length >= 10 ? d.slice(-10) : d.length === 7 ? '868' + d : '';
  if (!d) return null;
  var cache = CacheService.getScriptCache(), key = 'deskag_' + d, hit = cache.get(key);
  if (hit) return hit === '-' ? null : JSON.parse(hit);
  var found = null;
  try {
    var ss = SpreadsheetApp.openById(deskProp_('ADVISOR_DESK_AGENT_SHEET') || DESK_AGENT_SHEET);
    var norm = function (x) { var y = String(x || '').replace(/\D/g, ''); return y.length >= 10 ? y.slice(-10) : y.length === 7 ? '868' + y : ''; };
    var no = '';
    var v = ss.getSheetByName('HELP868 Agents').getDataRange().getValues(), h = v[0].map(function (x) { return String(x).toLowerCase().replace(/[^a-z]/g, ''); });
    var cn = h.indexOf('agentno'), cp = h.indexOf('whatsappnumber'), ca = h.indexOf('active');
    v.slice(1).forEach(function (r) { if (!no && norm(r[cp]) === d && (ca < 0 || /^yes$/i.test(String(r[ca]).trim()))) no = String(r[cn]).trim().toUpperCase(); });
    if (no) {
      var name = Object.keys(DESK_AGENTS).filter(function (k) { return DESK_AGENTS[k].code === no; })[0];
      var bank = ss.getSheetByName('Agent Skill Bank').getDataRange().getValues(), bh = bank[0].map(function (x) { return String(x).toLowerCase().replace(/[^a-z]/g, ''); });
      var bn = bh.indexOf('agentno'), ba = bh.indexOf('active'), be = bh.indexOf('email'), bm = bh.indexOf('agent');
      var row = bank.slice(1).filter(function (r) { return String(r[bn]).trim().toUpperCase() === no && /^active$/i.test(String(r[ba]).trim()); })[0];
      if (name && row) found = { code: no, name: String(row[bm]).replace(/^[^-]*-\s*/, '').trim() || name, email: /@/.test(String(row[be])) ? String(row[be]).trim() : '', mgr: DESK_AGENTS[name].mgr };
    }
  } catch (e) { Logger.log('deskAgentByPhone_: %s', e); return null; }
  cache.put(key, found ? JSON.stringify(found) : '-', 600);
  return found;
}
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

/* The on and off switch for saving fact finds to FactFind360 drafts (28 Dec 2026). Run from the editor.
   While ADVISOR_DESK_LIVE is not yes, only the test chat (the Branch Manager's own number) is served, so only it saves. */
function deskSiteDraftsOn() { deskProps_().setProperty('ADVISOR_DESK_SITE_DRAFTS', 'yes'); Logger.log('FactFind360 drafts save: on'); }
function deskSiteDraftsOff() { deskProps_().deleteProperty('ADVISOR_DESK_SITE_DRAFTS'); Logger.log('FactFind360 drafts save: off'); }
/* Agents stage switch (28 Dec 2026). Run from the editor; never edit Script Properties by hand (the UI shows only 50 of them).
   On: the 19 listed agents get preview, edit, priorities and the bar; Submit to client stays closed. Off: test chats only.
   Way back: remove the front desk's "Client fact find" tap FIRST, then run deskAgentsOff. */
function deskAgentsOn() { deskProps_().setProperty('ADVISOR_DESK_STAGE', 'agents'); Logger.log('Advisor Desk agents stage: on'); }
function deskAgentsOff() { deskProps_().deleteProperty('ADVISOR_DESK_STAGE'); Logger.log('Advisor Desk agents stage: off (test chats only)'); }
