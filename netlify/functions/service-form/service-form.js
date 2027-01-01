/**
 * service-form: the Service Desk's helper for the forms agents complete on WhatsApp (HELP 868).
 *
 * WHAT IT DOES
 *   make   fills the service questionnaire (2000-03-147), the medical request form (2025-11-278 V1.2) or the PMAR sample from
 *          the answers given in the chat. With stage "preview" it sends a picture of the filled form, so the agent sees the form
 *          itself before it is final. Without it, it sends it into the agent's own chat as a PDF, the way the fact find desk does. No person is ever shown an address.
 *          When WhatsApp takes no ordinary file (a client answers more than 24 hours after the agent last wrote), the desk's own
 *          workflow is told instead, and sends the same PDF inside a message WhatsApp has approved.
 *   who    the agent's number for the form, from the branch's agent list. tests  adds one tap to the tests chosen so far.
 *   date   reads a typed date, or says it could not.
 *   again  opens the collecting address once more when WhatsApp could not take the file.
 *   link   makes a code (SQ-XXXXXX) for one agent to forward to one client. It ends after 14 days or once it is used.
 *   open   says whether a code can still be used, before the client sees any question, and whose client they are. The agent's
 *          photo, when the branch has one, goes into the client's chat first.
 *   done   the client has finished on WhatsApp: fills the form, ends the code, and tells the agent's chat.
 *   /w/    the same questions on a web page, for a client who would rather use a browser. It opens only from a code that is
 *          still good, from its own random address, and ends the same way as done.
 *
 *   update, sample, topic, question   after a client's questionnaire: the type of policy they have, the sample contract for it, plain
 *          answers taken from that contract (samples.js), and their own questions passed to their agent. See THE CLIENT'S POLICY.
 *
 * WHAT IT HOLDS
 *   Filled forms, under a random 48-character name. The collecting address works for 10 minutes and closes a minute after the
 *   first collection, because respond.io and WhatsApp may each take the file once (as desk-pdf found for the fact find). In case
 *   the send fails, the form then waits in the private store, where no address opens it: 15 minutes if it was collected, up to
 *   24 hours if it never was. Codes, with the agent's respond.io contact number, the
 *   respond.io address that wakes the agent's chat and, once opened, the opener's contact number. No client name is ever kept with a code. Everything past its time is deleted.
 *   Nothing is in this file that opens anything: requests need the desk's key, and only its hash is in templates.js. The key that
 *   sends on respond.io is not here either: the branch's Google script keeps it and does the sending (ServiceForms.gs). If it can't, the desk is told so.
 *
 * REQUEST BODY
 *   Plain text, [[field]]value[[field]]value, because respond.io puts typed words in as they are, and a quote mark or a new
 *   line would break JSON. Answers are always 200 with JSON, so a workflow can branch on "state" instead of stopping.
 */
const crypto = require('crypto');
const { PDFDocument, StandardFonts, rgb } = require('./pdf-lib.min.js');
const { getStore, setEnvironmentContext } = require('./netlify-blobs.cjs');   // @netlify/blobs 8.2.0, as in desk-pdf
const T = require('./templates.js');
const PAGE = require('./page.js');
const M = require('./medical.js');
const A = require('./agents.js');
const P = require('./samples.js');
const picture = require('./preview.js');

const HEAD = { 'Cache-Control': 'no-store, no-transform', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const PICK_MS = 10 * 60000, TAKEN_MS = 60000, TAKES = 5, AFTER_MS = 15 * 60000, HOLD_MS = 24 * 3600000, LINK_DAYS = 14, KEEP_ENDED_DAYS = 30;
const DAY = 86400000, ABC = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';       // no 0/O, 1/I/L
const INK = rgb(0.06, 0.16, 0.42), RED = rgb(0.75, 0.05, 0.05), GREY = rgb(0.35, 0.35, 0.35);
const FIELDS = ['do', 'test', 'kind', 'stage', 'agent', 'who', 'hook', 'pick', 'spec', 'phone', 'm1', 'w1', 'w2', 'm3', 'p1', 'p2', 'p3', 'q_nt', 'f2', 'f5', ...Array.from({ length: 20 }, (_, i) => 'a' + (i + 1)), 'have', 'n', 'ta', 'tb', 'rsn', 'adq', 'dcq', 'text', 'way', 'pol', 'name', 'req', 'note', 'aname', 'ano', 'dob', 'maiden', 'rother', 'app', 'tother', 'doctor'];

const json = o => ({ statusCode: 200, headers: { ...HEAD, 'Content-Type': 'application/json; charset=utf-8' }, body: JSON.stringify(o) });
const plain = (code, t) => ({ statusCode: code, headers: { ...HEAD, 'Content-Type': 'text/plain; charset=utf-8' }, body: t });
const sha = s => crypto.createHash('sha256').update(s).digest();
const pick = n => Array.from({ length: n }, () => ABC[crypto.randomInt(ABC.length)]).join('');
const token = () => crypto.randomBytes(36).toString('hex').slice(0, 48);
const day = (ms, opts) => new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Port_of_Spain', ...opts }).format(new Date(ms));

/* An answer that was never given arrives empty, as its own {{placeholder}}, or as the word undefined: all mean "not asked". */
const clean = v => /\{\{\s*\$|^\s*(undefined|null)\s*$/i.test(v || '') ? '' : String(v || '')
  .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, '-')
  .replace(/[^\x20-\x7E\u00A1-\u00FF]/g, ' ').replace(/\s+/g, ' ').trim();

/* Only known fields count, each once, in the order the desk sends them, so typed words can't pass for another field. */
function parse(body) {
  let s = String(body || '');
  if (!s.includes('[[do]]') && /%5B%5Bdo%5D%5D/i.test(s)) { try { s = decodeURIComponent(s.replace(/\+/g, ' ')).replace(/=$/, ''); } catch (e) { return {}; } }   // the desk may send it as a form
  const out = {}; let at = -1, last = null, from = 0; const re = /\[\[([a-z0-9_]{1,12})\]\]/g; let m;
  while ((m = re.exec(s))) {
    const i = FIELDS.indexOf(m[1]); if (i <= at) continue;
    if (last) out[last] = s.slice(from, m.index);
    last = m[1]; at = i; from = re.lastIndex;
  }
  if (last) out[last] = s.slice(from);
  for (const k of Object.keys(out)) out[k] = clean(out[k]).slice(0, k === 'note' || k === 'req' ? 4096 : 400);
  return out;
}

function unseal(b64, key) {
  const b = Buffer.from(b64, 'base64'), d = crypto.createDecipheriv('aes-256-gcm', sha('service-form blanks ' + key), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28)); return Buffer.concat([d.update(b.subarray(28)), d.final()]);
}

/* ── drawing ───────────────────────────────────────────────────────────── */
function pen(page, font) {
  const H = page.getHeight();
  const put = (x, bottom, t, size, o = {}) => page.drawText(t, { x, y: H - bottom + size * 0.27, size, font: o.font || font, color: o.color || INK });
  const wide = (t, size) => font.widthOfTextAtSize(t, size);
  return { put, wide,
    fit(x, bottom, t, size, width, least = 5) { while (wide(t, size) > width && size > least) size -= 0.25; if (wide(t, size) > width) return false; put(x, bottom, t, size); return true; },
    tick(x, y) { const l = (a, b) => page.drawLine({ start: { x: x + a[0], y: H - y - a[1] }, end: { x: x + b[0], y: H - y - b[1] }, thickness: 1.7, color: INK }); l([-5, 0], [-1.5, 4]); l([-1.5, 4], [6, -4.5]); } };
}
function wrap(font, t, size, width) {
  const out = []; let cur = '';
  for (let w of t.split(' ')) {
    while (font.widthOfTextAtSize(w, size) > width) { let n = w.length; while (font.widthOfTextAtSize(w.slice(0, n), size) > width) n--; if (cur) { out.push(cur); cur = ''; } out.push(w.slice(0, n)); w = w.slice(n); }
    const x = cur ? cur + ' ' + w : w;
    if (font.widthOfTextAtSize(x, size) > width) { out.push(cur); cur = w; } else cur = x;
  }
  if (cur) out.push(cur); return out;
}

const ROW = [156, 178.2, 200.3, 222.4, 244.5, 266.7, 291, 313.2, 335.3, 357.4, 379.5, 401.7, 423.8, 445.9, 470.3, 492.4, 514.5, 538.9, 561, 585.4];   // middle of each pair of boxes
const LEFT = [298.7, 251.3, 230.4, 401.5, 360.2, 392.6, 318.8, 175.2, 174.9, 143.4, 204.6, 291, 303.8, 295.6, 419.1, 168.4, 313.3, 292.7, 392.5, 146.6];  // where each dotted line starts
const SHORT = { 'Every 3 months': '3 mths', 'Every 6 months': '6 mths', 'Every 12 months': '12 mths', 'A change I asked for': 'A change' };

/* The foot of the form, so nothing is typed twice and the agent only has to prepare it in DocuSign. d.on is the agent, d.known the
   client's address and phone from the branch's own list. The signatures, their dates and the agent's comments stay blank. */
function bottom(p, d) {
  const up = t => String(t || '').toUpperCase(), k = d.known || {}, on = d.on || {};
  p.fit(264, 758.9, up(d.name), 9.5, 306);
  if (!PAGE.NONE.test(d.pol)) p.fit(378, 700.2, d.pol, 9.5, 192);
  if (on.name) { p.fit(122, 719.4, on.name, 9.5, 446); p.fit(176, 904.8, up(on.name), 9.5, 156); }
  if (on.no) p.fit(416, 913.8, on.no, 9.5, 154);
  if (k.a1 && d.a9 !== 'No') { p.fit(131, 811.2, up(k.a1), 9, 185); p.fit(42, 835.6, up([k.a2, k.city].filter(Boolean).join(', ')), 9, 274); }
  p.fit(143, 858.9, k.home || (k.cell ? k.cell + ' (mobile)' : ''), 9, 173); p.fit(376, 858.9, k.work || (k.home && k.cell ? k.cell + ' (mobile)' : ''), 9, 194);
}

async function questionnaire(d, blank, now, own) {
  const doc = await PDFDocument.load(blank), page = doc.getPage(0);
  const mono = await doc.embedFont(StandardFonts.CourierBold), sans = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const p = pen(page, mono), more = [];
  if (!p.fit(116, 88.2, d.name.toUpperCase(), 10, 208)) { p.put(116, 88.2, 'See addendum', 9); more.push(['Life assured', d.name]); }
  if (!p.fit(405, 88.2, d.pol, 10, 165)) { p.put(405, 88.2, 'See addendum', 9); more.push(['Policy numbers', d.pol]); }
  p.put(440, 109, day(now, { day: 'numeric' }), 9); p.fit(507, 109, day(now, { month: 'long' }), 8, 40); p.put(549, 109, day(now, { year: 'numeric' }), 8);
  const note = { 2: d.a2 === 'Yes' ? d.f2 : '', 5: d.a5 === 'Yes' ? SHORT[d.f5] || d.f5 : '', 6: SHORT[d.a6] || d.a6, 17: d.a17 };
  for (let q = 1; q <= 20; q++) {
    const v = d['a' + q] || '', y = ROW[q - 1];
    if (v === 'Yes') p.tick(465.8, y); else if (v === 'No') p.tick(539.3, y);
    else if (v === 'Not sure') p.put(502.5 - p.wide(v, 7) / 2, y + 3, v, 7);
    if (note[q] && !p.fit(LEFT[q - 1] + 2, y + 9.6, note[q], 9, 425.5 - LEFT[q - 1] - 2)) more.push(['Question ' + q, note[q]]);
  }
  for (const [k, t] of [['m1', 'What is on my mind most today'], ['m3', 'The best time to reach me']]) if (d[k]) more.push([t, d[k]]);
  if (/^Yes/.test(d.q_nt || '') && d.note) { more.push(['Added by the client', d.note]); if (d.a20 === 'Yes') p.put(149, 595, 'See addendum', 8); }
  bottom(p, d);
  const how = own ? 'Answered by the client' : 'Answered by the client with the agent on WhatsApp';
  const foot = (pg) => {
    const t = how + ', ' + day(now, { day: 'numeric', month: 'long', year: 'numeric' }) + '.';
    pg.drawText(t, { x: 572.4 - sans.widthOfTextAtSize(t, 7), y: 29, size: 7, font: sans, color: GREY });
    if (d.test) for (const y of [996, 12]) pg.drawText('TEST, not for a real client', { x: 250, y, size: 9, font: bold, color: RED });
  };
  foot(page);
  if (more.length) {
    const pg = doc.addPage([612, 1008]); let y = 950;
    pg.drawText('ADDENDUM TO SERVICE QUESTIONNAIRE, FORM 2000-03-147', { x: 40, y, size: 12, font: bold }); y -= 16;
    for (const t of wrap(sans, 'Life assured: ' + d.name + '.  Policy: ' + d.pol, 9, 530)) { pg.drawText(t, { x: 40, y, size: 9, font: sans }); y -= 12; }
    pg.drawLine({ start: { x: 40, y }, end: { x: 572, y }, thickness: 0.8 }); y -= 20;
    for (const [h, t] of more) {
      pg.drawText(h, { x: 40, y, size: 10, font: bold }); y -= 15;
      for (const l of wrap(mono, t, 9.5, 530)) { pg.drawText(l, { x: 40, y, size: 9.5, font: mono, color: INK }); y -= 13; }
      y -= 10;
    }
    foot(pg);
  }
  doc.setTitle('Service Questionnaire'); return doc.save();
}

/* The PMAR sample keeps its SAMPLE marks. Only the name, policy number and special request go on: the doctor completes the rest. */
async function pmar(d, key) {
  const doc = await PDFDocument.load(unseal(T.pmar, key)), mono = await doc.embedFont(StandardFonts.CourierBold);
  const p = pen(doc.getPage(0), mono), q = pen(doc.getPage(2), mono);
  const w = d.name.toUpperCase().split(' '), rows = [[230, w[0]], [247.2, w.slice(1, -1).join(' ')], [264.1, w.length > 1 ? w[w.length - 1] : '']];
  let full = true;
  for (const [bottom, t] of rows) if (t.length <= 25) [...t].forEach((c, k) => p.put(123 + 18.47 * k, bottom, c, 9)); else full = p.fit(121, bottom, t, 9, 455) && full;
  const n = d.pol.replace(/\s/g, '');
  if (n.length <= 10) [...n].forEach((c, k) => p.put(382.1 + 18.27 * k, 83.2, c, 9)); else full = p.fit(379, 83.2, d.pol, 9, 178) && full;
  const no = ((d.ano || '').match(/[A-Za-z]?\d{3,6}/) || [''])[0].toUpperCase() || M.agentNumber(d.aname);
  if (d.aname) p.fit(379, 99.5, d.aname.toUpperCase(), 9, 178);
  [...no.slice(0, 6)].forEach((c, k) => p.put(382.1 + 18.27 * k, 115.7, c, 9)); p.put(379, 131.9, 'RICKY RAMPERSAD BRANCH', 9);
  if (d.spec !== 'None' && d.req) {
    let done = false;
    for (const [size, step, max] of [[9, 11.1, 6], [7, 8.6, 8], [6, 7.2, 10], [5, 6, 12]]) {
      const L = wrap(mono, d.req, size, 308); if (L.length > max) continue;
      L.forEach((t, k) => q.put(55.6, 282 + step * k, t, size)); done = true; break;
    }
    full = full && done;
  }
  doc.setTitle('PMAR sample'); return { bytes: await doc.save(), full };
}

/* What the agent should look at first, one line each. */
function flags(d) {
  const f = [], low = t => t.toLowerCase().replace(/\bi\b/g, 'they').replace(/\bmy\b/g, 'their');
  if (d.a5 === 'Yes') f.push('Problem not sorted out' + (d.f5 ? ': ' + low(d.f5) : ''));
  if (d.a1 === 'No') f.push('Not satisfied with the service');
  if (d.a2 === 'Yes') f.push('Would like explained' + (d.f2 ? ': ' + low(d.f2) : ''));
  if (d.a3 === 'No') f.push('Not happy with explanations so far');
  if (d.a4 === 'No') f.push('Not happy with the policies or how they pay');
  if (d.a9 === 'No') f.push('Name or address to correct');
  if (d.a10 === 'No') f.push('Date of birth to correct');
  if (d.a11 && d.a11 !== 'Yes') f.push(d.a11 === 'No' ? 'Beneficiary to update' : 'Beneficiary to check');
  if (d.a12 && d.a12 !== 'Yes') f.push('Beneficiary may not know where the policies are');
  if (d.a13 && d.a13 !== 'Yes') f.push('No current Will, or not sure');
  if (d.a15 && d.a15 !== 'Yes') f.push('Income not planned for if they could not work');
  if (d.a17 === 'Longer, or never') f.push('Financial plan needs a review');
  if (d.a18 === 'Yes') f.push('Has someone we could help');
  if (d.a19 === 'Yes') f.push('Knows someone for a career with us');
  if (d.a20 === 'Yes') f.push('Has a question for you');
  if (/^Yes/.test(d.q_nt || '') && d.note) f.push('Left a note, on page 2 of the form');
  return f;
}
const NONE = 'Nothing urgent. Every answer is on the form.';
const lines = f => f.length ? f.map(x => '• ' + x).join('\n') : NONE;
/* The same on one line, for WhatsApp's approved message, which takes no line breaks and 1,024 characters in all. */
function short(f) {
  let t = '', k = 0;
  for (; k < f.length; k++) { const n = t + (t ? '; ' : '') + f[k]; if (n.length > 480) break; t = n; }
  return !f.length ? NONE : t + (k < f.length ? '; and ' + (f.length - k) + ' more on the form.' : '.');
}
/* A client answering alone comes from an agent's link, or from the branch's own WhatsApp with no agent ("busy-front", and the agent's name if they gave one). */
const front = d => /^busy-front/.test(d.way || ''), alone = d => /^busy-(front|client)/.test(d.way || '');
const named = d => safe(d.said || '').slice(0, 60);
/* Someone with no policy yet skips questions 1 to 12, which are about policies. */
const newcomer = d => PAGE.NONE.test(d.pol || ''), polOf = d => newcomer(d) ? 'no policy with us yet' : 'policy ' + safe(d.pol);
/* HOW THEY PAY. Not on Guardian Life's form: asked by the branch, so a client who pays by hand hears about the easier ways. Ricky Rampersad,
   29 Dec 2026: "are they aware that we accept credit card payments and they can pay recurring online". Someone whose payment already goes by
   itself, or who already uses a card, is not offered it. For the agent's note only, never on the form. */
const BYHAND = PAGE.BYHAND, PORTAL = PAGE.PORTAL;
function pays(d) {
  if (!d.p1) return '';
  const hand = BYHAND.includes(d.p1), out = ['Today: *' + safe(d.p1) + '*'];
  if (hand && d.p2 && !/happy/i.test(d.p2)) {
    const help = /help/.test(d.p3 || '');
    out.push(help ? 'They asked for *your help* to pay by card or set up automatic payment' : 'They asked about paying by card or automatic payment, and we sent them to myGGonline');
    out.push('Your follow-up: ' + (help ? 'sit with them while they set it up. They type their own card details, never you' : 'ask if it worked, and offer to sit with them') + '. Check first that their policy can take automatic payment');
    out.push('Ask: *"Which date each month would suit you best?"*');
  } else if (hand) out.push(d.p1 === 'Not sure' ? 'Your follow-up: check how this policy is being paid, so it does not fall behind' : 'They are happy as they are, so leave it there');
  else out.push('Nothing to change here');
  return '*How they pay*\n' + out.map(x => '• ' + x).join('\n');
}
/* WhatsApp asks "yes, and what?" in one tap: "Yes, a claim" is Yes to question 5, about a claim. */
const ABOUT = { a2: ['f2', PAGE.Q[1].f.o], a5: ['f5', PAGE.Q[4].f.o] };
function split(d) {
  for (const [q, [f, all]] of Object.entries(ABOUT)) {
    const m = /^Yes, (?:my |an? )?(.+)$/.exec(d[q] || ''); if (!m) continue;
    d[q] = 'Yes'; d[f] = all.find(o => o.toLowerCase().replace(/^(my|an?) /, '').startsWith(m[1].toLowerCase())) || 'Something else';
  }
  if (d.p1 && !BYHAND.includes(d.p1)) d.p2 = d.p3 = ''; if (/happy/i.test(d.p2 || '')) d.p3 = '';
}
/* Openings the answers point to, beyond the concerns above them. For the agent only: they never go on the form or to the client. */
function openings(d) {
  const f = [], y = k => d[k] === 'Yes', n = k => d[k] === 'No' || d[k] === 'Not sure';
  if (newcomer(d)) f.push('First policy: they have none with us yet, so begin with a full fact find');
  if (d.m1 === 'Protect my family') f.push('Family protection: it is on their mind today');
  if (d.m1 === 'Health costs') f.push('Health cover: it is on their mind today');
  if (/^Children/.test(d.m1 || '')) f.push('Education plan: their children\'s future is on their mind today');
  if (d.m1 === 'My retirement') f.push('Retirement plan: it is on their mind today');
  if (n('a15')) f.push('Income protection: no plan yet, or not sure, if they could not work');
  if (y('a16')) f.push('Mortgage protection: they own their home, so ask if it is covered');
  if (n('a14')) f.push('Life and health cover: no group plan at work, or not sure');
  if (y('a14')) f.push('Group plan at work: check what it leaves out, and what stays if they change jobs');
  if (d.a8 === 'Yes') f.push('Policies elsewhere: offer to look at the whole picture together');
  return f;
}
/* What the foot of the form still needs, for the agent. */
function docu(d) {
  const k = d.known;
  return '*For DocuSign:*\n' + (!k ? "The bottom has your client's name, the policy number, your name and your agent number. We couldn't match that name and policy number to your client list just now, so please add the address and phone."
    : d.a9 === 'No' ? 'The bottom is filled in for you. Your client said the name or address needs correcting, so the address is left for you to add.' : "The bottom is filled in for you, with your client's address and phone from our records, your name and your agent number.")
    + '\nStill blank: your comments, the signatures and the signing dates.';
}
const NEXT = '*Your next step:* check the form, prepare it in DocuSign and send it to your client to sign.';
/* THE COACHING NOTE. For the agent, with the finished form, when the client answered alone. Built only from that client's own answers:
   what they told us, what it tells the agent, where to focus, what to ask and where it can lead. The first ones that fit are used, the
   client's own problem ahead of everything, because nobody buys from someone who has not put a wrong thing right. It never goes on the
   form or to the client. Ricky Rampersad, 29 Dec 2026: "what the focus should be on, guiding the agents and coaching them". */
const no = (d, k) => d[k] === 'No' || d[k] === 'Not sure';
const COACH = [
  [d => d.a5 === 'Yes' || d.m1 === 'A problem to fix', 'Something was not sorted out for me.', 'Trust comes first. Put this right before you talk about anything else.', 'fix it, then tell them the day it was done.', ['Tell me what happened, from the start.', 'What would put it right for you?'], 'a problem handled well is the best reason to review everything else.'],
  [d => newcomer(d), 'I have no policy with Guardian Life yet.', 'They came to you. They are already thinking about it.', 'a full fact find, before any product.', ['What made you reach out to us now?', 'Who depends on you today?'], 'their first plan, built around the people they named.'],
  [d => d.a12 && no(d, 'a12'), "My beneficiary doesn't know where my policies are.", 'Their family could struggle to claim when they need the money most.', 'a short talk with the client and the beneficiary together.', ['If something happened tomorrow, who would your family call first?', 'How many months could they manage on what is in place now?'], 'check the beneficiary, review the cover, and meet the next client in the family.'],
  [d => d.a11 && no(d, 'a11'), 'My beneficiary may not be right.', 'The money could go to the wrong person, or be held up.', 'the change of beneficiary form, done with them.', ['Who would you want this money to reach?', 'What would you want it to do for them?'], 'their answer tells you how much cover they really need.'],
  [d => no(d, 'a15'), 'I have not planned for my income if I could not work.', 'One illness or accident could stop everything else they are paying for.', 'income protection and critical illness cover.', ['If you could not work for six months, what would you pay first?', 'Where would that money come from?'], 'show the monthly gap in dollars, then the plan that fills it.'],
  [d => d.m1 === 'Protect my family', 'Protecting my family is what I think about most.', 'They have told you why they would buy. Stay with that.', 'whether the cover they have matches the people who depend on them.', ['If your income stopped tomorrow, how long would your family be all right?', 'What would you never want them to have to give up?'], 'life cover sized to those answers.'],
  [d => d.m1 === 'Health costs', 'Health costs are what I think about most.', 'Illness, and what it costs, is already on their mind.', 'health and critical illness cover.', ['If you had a serious illness, what would you want taken care of first?', 'What would treatment abroad do to your savings?'], 'individual health cover, with critical illness beside it.'],
  [d => /^Children/.test(d.m1 || ''), "My children's future is what I think about most.", 'There is a date attached to this, so waiting costs them.', 'an education plan, and cover so it is finished whatever happens.', ['What would you like in place for them by the time they finish school?', 'If you were not here, who would finish paying for it?'], 'an education plan with the parent protected.'],
  [d => d.m1 === 'My retirement', 'My retirement is what I think about most.', 'They are looking ahead, so talk about income and not about products.', 'the gap between what they will need each month and what they will have.', ['What would you like life to look like when you stop working?', 'What will be paying you every month by then?'], 'a pension or annuity plan started now, while time helps.'],
  [d => d.m1 === 'Easier premiums' || d.a4 === 'No', 'My policies, or how I pay, are not right for me.', 'This policy could lapse if nobody listens.', 'keep the cover, and change the date or the way they pay.', ['Which date and way of paying would make this easy for you?', 'What would your family lose if this policy stopped?'], 'once paying is easy, review what the policy covers.'],
  [d => d.a13 && no(d, 'a13'), 'I do not have a current Will.', 'Their family could wait a long time for what is theirs.', 'how a policy with a named beneficiary pays without waiting for a Will.', ['Who would look after things for your family if you were not here?', 'Would they have money to use while they wait?'], 'life cover that gives the family money to use sooner.'],
  [d => d.a16 === 'Yes', 'I own my home.', 'It is often the biggest thing a family has to protect, and the biggest debt.', 'mortgage protection.', ['If you were not here, could your family stay in the home?', 'Is the mortgage covered if you are sick, or only if you pass away?'], 'cover that matches the balance on the mortgage.'],
  [d => d.a14 === 'Yes', 'I have a group plan at work.', 'That cover usually ends when the job does.', 'what is theirs to keep, whoever they work for.', ['What happens to this cover if you change jobs or retire?', 'How much of it would reach your family?'], 'personal cover beside the group plan.'],
  [d => d.a17 === 'Longer, or never', 'My plan has not been reviewed for a long time.', 'Their life has changed and their cover has not.', 'a full review of every policy.', ['What has changed for you since you took these policies?', 'Which of those changes is not covered yet?'], 'the review itself shows what is missing.'],
  [d => d.a18 === 'Yes', 'There is a friend or relative you could help.', 'They trust you enough to share a name.', 'thank them, then ask for one introduction.', ['Who came to mind when you answered that?', 'What would you like me to help them with?'], 'one warm introduction before you leave the meeting.'],
];
/* The first words of the meeting: why this client bought, in their own reason, and whether they feel it has helped. */
const BOUGHT = { 'Protect my family': 'to protect your family', 'To save or invest': 'to save for the future', 'For my retirement': 'for your retirement', 'For my children': 'for your children', 'My home or loan': 'to protect your home or loan', 'For health costs': 'to be ready for health costs' };
function opener(d) {
  if (!d.w1) return '';
  const why = BOUGHT[d.w1], good = /^(Peace|It paid|My savings|Used for)/.test(d.w2 || '');
  const ask = why ? '*"You told us you bought your policy ' + why + '. Does it still do that the way you want?"*' : '*"Let me show you, in plain words, what your policy does for you today. Then you tell me what is missing."*';
  return ask + (d.w2 ? '\n' + (good ? 'They already feel its value, so build on that.' : 'They may not see its value yet. Explain what they have before you offer anything new.') : '');
}
/* "Not sure" is never quoted to the agent as a "No". */
const UNSURE = { "My beneficiary doesn't know where my policies are.": ['a12', "I'm not sure my beneficiary knows where my policies are."], 'I have not planned for my income if I could not work.': ['a15', "I'm not sure I have planned for my income if I could not work."], 'I do not have a current Will.': ['a13', "I'm not sure I have a current Will."] };
const quote = (d, said) => UNSURE[said] && d[UNSURE[said][0]] === 'Not sure' ? UNSURE[said][1] : said;
/* What the agent reads before the meeting. */
function brief(d) {
  const w = [['m1', 'On their mind today'], ['w1', 'Why they bought their policy'], ['w2', 'How it has helped them'], ['m3', 'Best time to reach them']].filter(([k]) => d[k]).map(([k, t]) => '• ' + t + ': *' + safe(d[k]) + '*').join('\n');
  const c = COACH.filter(([fits]) => fits(d)).slice(0, 2);
  return (w ? '*Before you meet*\n' + w + '\n\n' : '') + (opener(d) ? '*Open with this*\n' + opener(d) + '\n\n' : '')
    + c.map(([, said, tells, focus, [a, b], opens], i) => '*' + (i ? 'Then talk about this' : 'Start here') + '*\n' + 'They told us: _"' + quote(d, said) + '"_\nWhat it tells you: ' + tells + '\nYour focus: ' + focus + '\nAsk: *"' + a + '"*\nThen ask: *"' + b + '"*\nWhere it can lead: ' + opens).join('\n\n')
    + (c.length ? '\n\n' : '') + (pays(d) ? pays(d) + '\n\n' : '') + '*Also on the form*\n' + lines(flags(d)) + (openings(d).length ? '\n\n*Other openings*\n' + lines(openings(d).slice(0, 4)) : '');
}
/* The client's answers in a few lines, for when the picture of the form can't be shown. WhatsApp takes 1,024 characters in a question. */
function recap(d) {
  const a = Array.from({ length: 20 }, (_, i) => (i + 1) + '. ' + safe(d['a' + (i + 1)] || 'not answered'));
  return '*' + safe(d.name).slice(0, 80) + '*, ' + polOf(d).slice(0, 60) + '\n\n' + [0, 5, 10, 15].map(i => a.slice(i, i + 5).join('  ')).join('\n');
}
/* The client's last words from us, on WhatsApp and on the page. His wording, 29 Dec 2026. */
const closing = f => 'Your information will be reviewed by your ' + (f ? 'assigned ' : '') + 'agent, and the DocuSign documents will be sent to you for your signature.';
/* Safe to drop into a message or another request. */
const safe = s => String(s).replace(/["\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim();

/* Netlify's own connectLambda reads copies that can be a minute old. A code opened, answered and ended within that minute has
   to be read as it is now, so this asks for the store's uncached address as well. */
function open(event, h, name) {
  const b = JSON.parse(Buffer.from(event.blobs, 'base64').toString('utf8'));
  setEnvironmentContext({ deployID: h['x-nf-deploy-id'], siteID: h['x-nf-site-id'], edgeURL: b.url, uncachedEdgeURL: b.url_uncached, token: b.token, primaryRegion: b.primary_region });
  return getStore(b.url_uncached ? { name, consistency: 'strong' } : name);
}

/* ── storage ───────────────────────────────────────────────────────────── */
async function keep(store, bytes, name, now) {
  const t = token();
  await store.set('f/' + t, Buffer.from(bytes), { metadata: { name, until: now + PICK_MS, gone: now + HOLD_MS, left: TAKES } });
  return t;
}
/* One collection. The first one brings the closing time down to a minute from then. */
async function collect(store, t, method, now) {
  const got = await store.getWithMetadata('f/' + t, { type: 'arrayBuffer' }), m = got && got.metadata;
  if (!got || !got.data || !m) return null;
  if (!(m.until > now) || m.left < 1) { if (!(m.gone > now)) await store.delete('f/' + t); return null; }
  const buf = Buffer.from(got.data);
  if (method === 'GET') {
    const until = Math.min(m.until, m.taken ? m.until : now + TAKEN_MS);
    await store.set('f/' + t, buf, { metadata: { ...m, taken: true, left: m.left - 1, until, gone: Math.min(m.gone, now + AFTER_MS) } });
  }
  return { buf, name: m.name };
}
async function sweep(store, now) {
  try {
    const { blobs } = await store.list({ prefix: 'f/' });
    for (const b of blobs || []) { const m = await store.getMetadata(b.key); if (!m || !(m.metadata && m.metadata.gone > now)) await store.delete(b.key); }
    for (const b of (await store.list({ prefix: 'e/' })).blobs || []) { const e = await store.get(b.key, { type: 'json' }); if (!e || e.until < now) await store.delete(b.key); }
    for (const b of (await store.list({ prefix: 'n/' })).blobs || []) { const e = await store.get(b.key, { type: 'json' }); if (!e || e.until < now) await store.delete(b.key); }
    for (const b of (await store.list({ prefix: 's/' })).blobs || []) { const e = await store.get(b.key, { type: 'json' }); if (!e || e.until < now) await store.delete(b.key); }
    for (const b of (await store.list({ prefix: 'q/' })).blobs || []) { const e = await store.get(b.key, { type: 'json' }); if (!e || e.until < now) await store.delete(b.key); }
    const codes = await store.list({ prefix: 'c/' });
    for (const b of codes.blobs || []) { const c = await store.get(b.key, { type: 'json' }); if (!c || c.until + KEEP_ENDED_DAYS * DAY < now) { await store.delete(b.key); if (c && c.web) await store.delete('w/' + c.web); if (c && c.who) await store.delete('p/' + c.who); } }
  } catch (e) {}
}
/* Can this person use this code now? */
async function look(store, d, now) {
  const m = /SQ-?([A-Z2-9]{6})(?![A-Z0-9])/.exec((d.text || '').toUpperCase());
  let code = m && m[1];
  if (d.do === 'done' && !code && /^\d{3,20}$/.test(d.who || '')) { const p = await store.get('p/' + d.who, { type: 'json' }); code = p && p.code; }   // the code this person opened last
  const c = code ? await store.get('c/' + code, { type: 'json' }) : null;
  const state = !c ? 'unknown' : c.used ? 'used' : c.until < now ? 'ended' : !d.who ? 'unknown' : c.agent === d.who && !c.test ? 'own' : c.who && c.who !== 'web' && c.who !== d.who ? 'other' : 'ok';
  return { code, c, state };
}

/* The agent sends the client's name and policy number once, in one message, when making the link. The client is never asked for them. */
function told(t) {
  t = String(t || ''); const none = /\b(none yet|no policy)\b/i.test(t), pols = t.match(/\b[A-Za-z]{0,4}\d[A-Za-z0-9-]{4,19}\b/g) || [];
  let n = t; for (const p of pols) n = n.replace(p, ' ');
  n = n.replace(/\b(none yet|no policy( yet)?|full name|client'?s?|name|policy|policies|numbers?|nos?\.?|and|is)\b(?!')/gi, ' ').replace(/[^A-Za-z\u00C0-\u00FF'. -]/g, ' ').split(/\s+/).filter(w => /[A-Za-z\u00C0-\u00FF]/.test(w)).join(' ').replace(/^[ .'-]+|[ '-]+$/g, '').trim();
  return n.length > 4 && / /.test(n) && (pols.length || none) ? { name: n.slice(0, 120), pol: pols.length ? pols.slice(0, 6).join(', ').toUpperCase() : 'None yet' } : null;
}
/* The practice client. Anything made with this policy number is marked TEST and may be opened by the agent who made it. */
const PRACTICE = '1000000001', practice = pol => String(pol || '').trim() === PRACTICE;
/* THE SWITCH for real clients. On since 29 December 2026, after the made-up client passed on WhatsApp and in the browser. Set it to false and a link can be made for the practice client only. */
const CLIENTS_ON = true;
const SOON = 'Sending it to your client opens very soon. For now, please go through it together with your client, right here on WhatsApp.';
const NOLINK = 'We could not make the link just now. Please try again in a few minutes, or go through it together with your client here.';
const first = n => safe(n).split(' ')[0].slice(0, 30), ending = pol => PAGE.NONE.test(pol) ? 'no policy with us yet' : 'policy ending *' + safe(pol).split(/[, ]+/)[0].slice(-4) + '*';
/* The same for the sample contracts: put in the private store once, for the clients who use the page. */
const SHELF = '2026-12-31';
async function shelf(store, key) {
  if ((await store.get('t/samples', { type: 'json' }) || {}).v === SHELF) return;
  const f = require('./samples-files.js'); await Promise.all(Object.keys(f).map(id => store.set('t/s-' + id, unseal(f[id], key), { metadata: {} }))); await store.setJSON('t/samples', { v: SHELF });
}
/* What the agent forwards. It reads as the agent's own words, and the address holds nothing but the one-time code. */
const forward = (d, who, code) => { const a = first(A.agent(d.agent).name), none = PAGE.NONE.test(who.pol); return 'Hi ' + first(who.name) + ", it's " + (a ? a + ' from' : 'your agent at') + ' the Ricky Rampersad Branch. Before we meet, could you answer a few easy questions about ' + (none ? 'what matters to you' : 'your policies') + "? You tap the answers on your phone, and you can stop and finish later. I'll go through them before I call, so our time is all about you.\n\nhttps://rickyrampersadbranch.com/service/?c=" + code; };
const YOURS = 'Your agent';
/* The agent's photo, into the client's chat, ahead of the greeting. */
async function greet(store, who, a, now) {
  try {
    const go = await call(store, who, now), pick = await keep(store, Buffer.from(a.photo, 'base64'), 'Your-agent.png', now);
    await go.send([{ pick, name: 'Your-agent.png', type: 'image' }], '');
  } catch (e) { console.error('service-form photo', e && e.name); }
}

/* THE CLIENT'S ADDRESS AND PHONE. They are in the branch's own list, which this site never reads. The branch's Service script does: it
   knows the desk by a proof made from its key (only the proof's hash is in the script). When a client answers on the web page there is no
   key, so the script gets a random one-time name and collects the question from here, as the sender does. It answers only when the
   policy is served by that agent and the name matches. No answer in time, or no match, leaves those lines blank. An answer is kept for the few
   minutes between the preview and the form, so both show the same, then deleted. */
const BOOK = 'https://script.google.com/macros/s/AKfycbxyyMDTSrkJsA1uy5l_iXrNfvjc6XIZ2Eyb-qH03Rm1eBpVoi3WgRtt603brdlFavhz-w/exec', BOOK_MS = 4700, KNOWN_MS = 30 * 60000;
async function book(store, q, proof) {
  const ref = proof ? '' : token(); let j = null;
  if (ref) await store.setJSON('e/' + ref, { until: Date.now() + ERRAND_MS, look: q });
  try { j = await (await fetch(BOOK, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify(ref ? { action: 'svcform.look', ref } : { action: 'svcform.look', proof, look: q }), signal: AbortSignal.timeout(BOOK_MS) })).json(); } catch (e) { console.error('service-form look-up', e && e.name); }
  if (ref) await store.delete('e/' + ref);
  return j && j.ok === true ? j : null;
}
async function known(store, id, d, now) {
  const no = (d.on || {}).no, pols = String(d.pol || '').toUpperCase().match(/[A-Z]{0,4}\d[A-Z0-9-]{4,19}/g);
  if (!no || !pols) return null;
  const at = 'n/' + sha([id, d.pol, d.name].join('|')).toString('hex').slice(0, 48), had = await store.get(at, { type: 'json' });
  if (had && had.until > now) return had.k;
  const j = await book(store, { no, pols: pols.slice(0, 6), name: d.name }, d.proof);
  if (!j || !j.found) return null;
  const k = {}; for (const f of ['a1', 'a2', 'city', 'cell', 'home', 'work']) k[f] = clean(j[f]).slice(0, 80);
  await store.setJSON(at, { until: now + KNOWN_MS, k });
  return k;
}
/* Whose form it is, by their number on HELP 868. */
const agentOf = id => { const a = A.agent(id); return { name: a.name, no: M.agentNumber(a.name) }; };

async function act(d, key, store, base, now) {
  d.proof = sha('service-form look-up ' + key).toString('hex');
  if (d.do === 'again') {
    const f = /^[a-f0-9]{48}$/.test(d.pick || '') && await store.getWithMetadata('f/' + d.pick, { type: 'arrayBuffer' }), m = f && f.metadata;
    if (!f || !f.data || !m || !(m.gone > now)) return { state: 'ended' };
    await store.set('f/' + d.pick, Buffer.from(f.data), { metadata: { ...m, taken: false, left: TAKES, until: Math.min(now + PICK_MS, m.gone) } });
    return { state: 'ok', pick: d.pick };
  }
  if (d.do === 'link') {
    if (!/^\d{3,20}$/.test(d.agent || '')) return { state: 'error', say: NOLINK };
    const who = told(d.text); if (!who) return { state: 'again', say: '' };
    if (practice(who.pol)) d.test = '1'; else if (!CLIENTS_ON) return { state: 'soon', say: SOON };
    const code = pick(6);                                                         // one in 887 million, so no look-up first
    const until = now + LINK_DAYS * DAY;
    await store.setJSON('c/' + code, { agent: d.agent, until, test: !!d.test, name: who.name, pol: who.pol });
    await store.set('t/sq', unseal(T.sq, key), { metadata: {} });                  // the page has no key, so the blank waits in the private store
    await shelf(store, key).catch(e => console.error('service-form shelf', e && e.name));   // never in the way of the form
    await sweep(store, now);
    return { state: 'ok', code: 'SQ-' + code, until: day(until, { day: 'numeric', month: 'long' }), msg: forward(d, who, code),
      say: 'The message above is ready to forward to *' + safe(who.name) + '*, ' + polOf(who) + '. Please check first that they are happy to get it.\n\nThe link is for this client only. It works once and ends on ' + day(until, { day: 'numeric', month: 'long' }) + '. When they finish, the filled form comes to you here, with notes to help you prepare.' };
  }
  if (d.do === 'open') {
    const { code, c, state } = await look(store, d, now);
    if (state !== 'ok') return { state, web: '', agent: YOURS, way: 'busy-client', hi: '' };
    const mine = A.agent(c.agent), face = mine.photo ? greet(store, d.who, mine, now) : null;
    const web = c.web || token();
    await store.setJSON('c/' + code, { ...c, who: d.who, web, hook: HOOK.test(d.hook || '') ? d.hook : c.hook });
    if (/^\d{3,20}$/.test(d.who)) await store.setJSON('p/' + d.who, { code });
    if (!c.web) { await store.setJSON('w/' + web, { code }); await store.set('t/sq', unseal(T.sq, key), { metadata: {} }); }   // the page has no key, so the blank waits in the private store
    await face;                                                                   // a photo that can't be sent never holds the client up
    return { state, web: base + '/service-form/w/' + web, agent: mine.name || YOURS, way: PAGE.NONE.test(c.pol) ? 'busy-client-none' : 'busy-client', hi: first(c.name), mine: 'We have you as *' + safe(c.name) + '*, ' + ending(c.pol) + '.' };
  }
  if (d.do === 'front') {                                                         // a client with no link gave their name and policy number. Kept for this person only, until they finish
    if (!/^\d{3,20}$/.test(d.who || '') || !d.name || !d.pol) return { state: 'error', way: 'busy-front' };
    await store.setJSON('q/' + d.who, { name: d.name, pol: d.pol, nm: clean(d.aname).slice(0, 60), until: now + LINK_DAYS * DAY });
    return { state: 'ok', way: PAGE.NONE.test(d.pol) ? 'busy-front-none' : 'busy-front' };
  }
  if (d.do === 'who') { const no = M.agentNumber(d.aname); return { state: no ? 'ok' : 'ask', no }; }
  if (d.do === 'date') { const t = M.date(d.dob || d.app, now); return { state: t ? 'ok' : 'again' }; }
  if (d.do === 'tests') return M.tests(d);
  if (d.do === 'update' || d.do === 'sample' || d.do === 'topic' || d.do === 'question') return policy(store, d, now, id => unseal(require('./samples-files.js')[id], key));
  if (d.do !== 'make' && d.do !== 'done') return { state: 'error' };
  let link = null;
  if (alone(d) || d.do === 'done') {                                              // answering alone: their name and policy number were given once, before the questions
    d.do2 = d.do; d.do = 'done'; if (!front(d)) link = await look(store, d, now); d.do = d.do2; delete d.do2;
    if (link && link.state !== 'ok') return { state: link.state, say: '' };
    const k = link ? link.c : await store.get('q/' + d.who, { type: 'json' });
    if (k && k.name) { d.name = k.name; d.pol = k.pol; d.said = k.nm || ''; }
    if ((link && link.c.test) || practice(d.pol)) d.test = '1';
    split(d);
  }
  if (!d.name || !d.pol) return { state: 'error' };
  if (d.do === 'make' && d.kind === 'pmar') {
    const go = await call(store, d.agent, now);
    try {
      const r = await pmar(d, key); if (!r.full) { await go.stop(); return { state: 'toolong' }; }
      if (d.stage === 'preview') return await show(store, d, r.bytes, d.spec !== 'None' && d.req ? [0, 2] : [0], now, go);
      return await last(store, d, r.bytes, 'PMAR-sample.pdf', now, go);
    } catch (e) { await go.stop(); throw e; }
  }
  if (d.do === 'make' && d.kind === 'med') {
    const go = await call(store, d.agent, now);
    try {
      const bytes = await M.fill(d, unseal(T.med, key), now);
      if (d.stage === 'preview') return { ...await show(store, d, bytes, [0], now, go), text: M.summary(d, now) };
      return await last(store, d, bytes, 'Medical-Request-Form.pdf', now, go);
    } catch (e) { await go.stop(); throw e; }
  }
  if (d.do === 'make' && d.stage === 'preview') {
    const go = await call(store, d.agent, now);
    try {
      if (!alone(d)) { d.on = agentOf(d.agent); const t0 = Date.now(); d.known = await known(store, d.agent, d, now); console.log('service-form look-up ' + (d.known ? 'found' : 'none') + ' ' + (Date.now() - t0) + ' ms'); }   // a client answering alone is never shown an address
      const bytes = await questionnaire(d, unseal(T.sq, key), now, alone(d));
      const r = await show(store, d, bytes, (await PDFDocument.load(bytes)).getPageCount() > 1 ? [0, 1] : [0], now, go);
      return alone(d) ? { ...r, say: r.state === 'ok' ? first(d.name) + ', this is your form, filled in for you.' : recap(d) } : r;
    } catch (e) { await go.stop(); if (alone(d)) return { state: 'error', say: recap(d) }; throw e; }
  }
  if (T.wake) d.wake = unseal(T.wake, key).toString('utf8');
  return finish(d, unseal(T.sq, key), store, now, link);
}

/* The filled form as a picture in the agent's chat, one picture a page. It says PREVIEW on it (the PMAR says SAMPLE), so it can't be used as the form. */
async function show(store, d, bytes, pages, now, go) {
  const doc = await PDFDocument.load(bytes), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  if (d.kind !== 'pmar') for (const pg of doc.getPages()) { const t = 'PREVIEW, not the final form', w = bold.widthOfTextAtSize(t, 11), h = pg.getHeight(); pg.drawRectangle({ x: 306 - w / 2 - 8, y: h - 17, width: w + 16, height: 16, color: rgb(1, 1, 1), opacity: 1 }); pg.drawText(t, { x: 306 - w / 2, y: h - 13, size: 11, font: bold, color: RED }); }
  const pics = await picture(await doc.save(), pages), picks = [];
  for (let i = 0; i < pics.length; i++) picks.push(await keep(store, pics[i], 'Preview-' + (i + 1) + '.png', now));
  if (d.agent && !await go.send(picks.map((p, i) => ({ pick: p, name: 'Preview-' + (i + 1) + '.png', type: 'image' })), '')) { for (const p of picks) await store.delete('f/' + p); return { state: 'error' }; }
  return d.agent ? { state: 'ok' } : { state: 'ok', picks };
}

/* The finished form, sent to the agent's chat. */
async function last(store, d, bytes, name, now, go) {
  const pick = await keep(store, bytes, name, now);
  if (!d.agent) return { state: 'ok', pick, client: safe(d.name) };
  if (await go.send([{ pick, name, type: 'file' }], '')) return { state: 'ok', client: safe(d.name) };
  await store.delete('f/' + pick); return { state: 'error' };
}

/* SENDING. This site holds no key to WhatsApp. The branch's own Google script does, the one that already sends the fact find, so
   the files wait here under a random one-time name and the script is told that name. It trusts nothing in the call: it comes back to
   factfind360.com for the errand, which can be collected once, within a minute, and sends the files to that chat.
   The desk waits about ten seconds for an answer, so the script is called first and the form is filled while it wakes up: its errand
   says "not yet" until the files are there. Everything ends within DESK_MS of the desk's call. */
const SCRIPT = 'https://script.google.com/macros/s/AKfycbx776ORwmwhm2u4vx2YGQPC6bRR9gTQ-Y-Yc1up0FNGkCKGaQdet-APT1PJsrAxxJ3dsQ/exec', ERRAND_MS = 60000, DESK_MS = 8300, HEAD_START_MS = 250, LOOK_MS = 200, HOLD_ERRAND_MS = 8000;
const wait = ms => new Promise(ok => setTimeout(ok, ms));
async function call(store, agent, now, limit = DESK_MS) {
  if (!/^\d{3,20}$/.test(agent || '')) return { send: async () => false, stop: async () => {} };
  const k = 'e/' + token();
  await store.setJSON(k, { wait: true, until: now + ERRAND_MS });
  const answer = fetch(SCRIPT, { method: 'POST', redirect: 'follow', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: 'svcform=' + k.slice(2), signal: AbortSignal.timeout(Math.max(1000, now + limit - Date.now())) })
    .then(r => r.json()).catch(e => { console.error('service-form errand', e && e.name); return null; });
  await Promise.race([answer, wait(HEAD_START_MS)]);               // filling the form keeps the machine busy, so let the call leave first
  return {
    stop: () => store.delete(k),
    async send(files, text) {
      if (!files.length && !text) { await store.delete(k); return false; }
      await store.setJSON(k, { agent, files, text: text || '', until: now + ERRAND_MS });
      const r = await answer;
      if (r && typeof r.ok === 'boolean') { await store.delete(k); if (!r.ok) console.error('service-form not sent', String(r.why || '').slice(0, 40)); return r.ok; }
      const left = await store.get(k, { type: 'json' });           // no answer in time. Not collected: take it back. Collected: it is being sent now
      if (left) { await store.delete(k); return false; }
      return true;
    } };
}
/* The script collects its errand, once. It may ask before the form is filled, and then it waits here for it. */
async function errand(store, t, now, hold = HOLD_ERRAND_MS) {
  const end = Date.now() + hold; let e;
  while ((e = await store.get('e/' + t, { type: 'json' })) && e.wait) { if (Date.now() > end) { e = null; break; } await wait(LOOK_MS); }
  if (!e) { return { ok: false }; }
  await store.delete('e/' + t);
  return e.until > now ? e.look ? { ok: true, look: e.look } : { ok: true, agent: e.agent, files: e.files, text: e.text } : { ok: false };
}

/* Fills the form, has it sent to the agent's chat, and only then ends a client's code. */
async function finish(d, blank, store, now, link) {
  const to = link ? link.c.agent : d.agent || '', go = await call(store, to, now);
  if (!front(d)) { d.on = agentOf(to); d.known = await known(store, to, d, now); }
  let bytes; try { bytes = await questionnaire(d, blank, now, !!link || front(d)); } catch (e) { await go.stop(); throw e; }
  const pick = await keep(store, bytes, 'Service-Questionnaire.pdf', now), f = flags(d);
  /* Next, for someone who answered alone: would they like an update on their policy? The desk's own step for that waits a few seconds, and does nothing if this form did not get through. */
  const next = !(link || front(d)) || newcomer(d) ? '' : link && link.page ? 's/' + link.page : d.wake && /^\d{3,20}$/.test(d.who || '') ? 's/' + d.who : '', poke = next && d.wake ? tell(d.wake, { who: d.who }) : null;
  const out = { state: 'ok', pick, client: safe(d.name), look: lines(f) + (link || front(d) ? '' : '\n\n' + docu(d)), look1: short(f), agent: link ? link.c.agent : '', told: '', say: closing(front(d)) };
  if (to) {
    const words = link ? "📋 *Your client's answers are in*\n\n*" + out.client + '*, ' + polOf(d) + ', has finished the service questionnaire. The filled form is above.\n\n' + brief(d) + '\n\n' + docu(d) + '\n\n' + NEXT
      : front(d) ? '📋 *A new service questionnaire, from the branch WhatsApp*\n\n*' + out.client + '*, ' + polOf(d) + (d.phone ? ', WhatsApp ' + safe(d.phone) : '') + ', has finished it. The filled form is above.\n\n' + (named(d) ? 'They say their agent is *' + named(d) + '*.' : 'They have no agent, or are not sure who it is.') + '\n\n' + brief(d) + '\n\n*Your next step:* choose their agent and pass this on. That agent prepares the form in DocuSign.' : '';
    if (await go.send([{ pick, name: 'Service-Questionnaire.pdf', type: 'file' }], words)) out.told = 'file';
    else if (link && link.c.hook) out.told = await tell(link.c.hook, { agent: to, client: out.client.slice(0, 120), pol: safe(d.pol).slice(0, 160), pick, kind: 'Service questionnaire', look: out.look, look1: out.look1 }) ? 'yes' : 'no';
    if (out.told === 'file' || out.told === 'yes') out.pick = '';                 // it is on its way: the desk needs no address
    else if (!link || !link.c.test) { await store.delete('f/' + pick); return { state: 'error' }; }   // the agent would never know: say so, and keep nothing
  }
  if (next) { await invite(store, next, d, to, now); out.next = true; await Promise.race([poke, wait(1200)]); }
  if (link) await store.setJSON('c/' + link.code, { agent: link.c.agent, until: link.c.until, test: link.c.test, web: link.c.web, who: d.who, used: now });   // their name and policy number go once it is finished
  if (front(d)) await store.delete('q/' + d.who);
  await sweep(store, now);
  return out;
}

/* THE CLIENT'S POLICY. Ricky Rampersad, 29 December 2026: "based on the policy numbers what type of policy it is ... would they like an update on
   the policy ... we've attached the sample contract ... And answer any question"; 31 December: "Set them up now".
   Once the questionnaire is in, the client is asked if they would like an update on their policy. The type of policy comes from the branch's own
   list, through the Service script, and only when it is sure who is asking (their WhatsApp number is on the policy, or they give the year they were
   born). They get the sample contract for that type, marked as a sample, and short answers taken from it. Anything about their own figures, anything
   they type, and any plan with no sample goes to their agent. Nothing here is on Guardian Life's form. Kept for a day, then deleted. */
const UPD_MS = DAY, TRIES = 2, MANY = 8;
async function invite(store, k, d, agent, now) { await store.setJSON(k, { agent, name: d.name, pol: d.pol, phone: d.phone || '', until: now + UPD_MS, tries: 0, asked: 0 }); return true; }
const nick = u => first(A.agent(u.agent).name) || 'your agent', years = s => s.year ? ', from ' + s.year : '';
const up = t => t[0].toUpperCase() + t.slice(1);
const DONE = u => 'Thank you, ' + first(u.name) + '. ' + up(nick(u)) + ' will be in touch.\n\nRicky Rampersad Branch';
async function kind(store, u, born, proof) {
  const pols = String(u.pol).toUpperCase().match(/[A-Z]{0,4}\d[A-Z0-9-]{4,19}/g), no = agentOf(u.agent).no; if (!no || !pols) return null;
  const j = await book(store, { no, pols: pols.slice(0, 6), name: u.name, plan: { phone: String(u.phone || '').replace(/\D/g, ''), born: born || '' } }, proof);
  return j && j.found ? j.sure ? { sure: true, pol: clean(j.pol).slice(0, 24), ...P.plan(j.plan, j.yr) } : { sure: false } : null;
}
const offer = u => u.kind && u.kind.name ? 'Your policy ending *' + safe(u.kind.pol).slice(-4) + '* is a *' + u.kind.name + '* plan.' : 'You told us about your ' + ending(u.pol) + '.';
const intro = u => { const s = P.S[u.kind.id]; return 'This is the *sample contract* for ' + s.name + ". It is Guardian Life's wording for this type of policy" + years(s) + '.\n\n*It is not your contract.* Your own amounts, dates and benefits are in your own contract, and they can differ. ' + up(nick(u)) + ' can go through your own with you.'; };
/* Tells the agent, in the agent's own chat. WhatsApp allows that only for a day after the agent last wrote to us. A client on the web page has no desk
   behind them to ask support for help, so the branch manager is told instead, and passes it on. */
const MANAGER = '571301696';
async function pass(store, u, words, now, web) {
  if (await (await call(store, u.agent, now)).send([], words)) return true;
  return !!web && u.agent !== MANAGER && !!await (await call(store, MANAGER, Date.now())).send([], '📨 *For ' + up(nick(u)) + '*, who could not be reached on WhatsApp just now. Please pass this on.\n\n' + words);
}
const wants = (u, sent) => '📄 *Your client would like an update*\n\n*' + safe(u.name) + '*, policy ' + safe(u.pol) + ', asked for an update on their policy after the questionnaire.\n\n'
  + (u.kind && u.kind.name ? '• Type of policy: *' + u.kind.name + '*\n' : '') + (sent ? '• We sent them the sample contract for it. It shows nobody\'s details.\n' : '• We have no sample contract to send for this one, so they are waiting to hear from you.\n')
  + '\n*Your next step:* have their own figures ready, like the cover, the premium and the date it is paid to, and go through their own contract with them.';
async function policy(store, d, now, file, web) {
  const k = 's/' + (web || d.who), u = /^\d{3,20}$/.test(d.who || '') || web ? await store.get(k, { type: 'json' }) : null;
  if (!u || !(u.until > now)) return { state: 'ended', say: '' };
  const save = x => store.setJSON(k, Object.assign(u, x)), proof = d.proof || '';
  if (d.do === 'update') {                                                         // before anything is asked: the type of policy, if we are already sure who this is
    const t = u.kind || await kind(store, u, '', proof); if (t && t.sure) await save({ kind: t });
    return { state: 'ok', say: offer(u) + '\n\n*Would you like an update on it?*' };
  }
  if (d.do === 'sample') {
    if (!u.kind && u.tries < TRIES) {
      const born = (/\b(19|20)\d\d\b/.exec(d.text || '') || [''])[0], t = await kind(store, u, born, proof);
      if (t && t.sure) await save({ kind: t });
      else if (t) { await save({ tries: u.tries + (d.text ? 1 : 0) }); if (u.tries < TRIES) return { state: 'ask', say: d.text ? 'That year doesn\'t match what we have. Please try once more. For example: *1980*' : 'To keep your policy private, please send the *year you were born*. For example: *1980*' }; }
    }
    const s = u.kind && P.S[u.kind.id];
    if (!s) {
      if (!u.told) await save({ told: await pass(store, u, wants(u, false), now, web) });
      return { state: u.told ? 'agent' : 'late', say: (u.kind && u.kind.name ? 'We don\'t have a sample contract for this type of policy here. ' : '') + up(nick(u)) + ' will go through your own policy with you, with your own figures.\n\nRicky Rampersad Branch' };
    }
    if (web) { const b = await file(u.kind.id); if (!b) return { state: 'error' }; if (!u.told) await save({ told: await pass(store, u, wants(u, true), now, web) }); return { state: 'ok', name: s.name, say: intro(u), pdf: Buffer.from(b).toString('base64'), topics: P.TOPICS.map(t => [t, s.t[t]]) }; }
    const go = await call(store, d.who, now), pick = await keep(store, await file(u.kind.id), 'Sample-' + s.name.replace(/ /g, '-') + '.pdf', now);
    if (!await go.send([{ pick, name: 'Sample-' + s.name.replace(/ /g, '-') + '.pdf', type: 'file' }], '')) { await store.delete('f/' + pick); return { state: 'error', say: 'We could not send the sample contract just now. ' + up(nick(u)) + ' will go through your policy with you.\n\nRicky Rampersad Branch' }; }
    await save({ sent: true });
    return { state: 'ok', say: intro(u) + '\n\n*What would you like to know?* Tap the button and choose.' };
  }
  if (d.do === 'topic') {
    if (/that s all|that's all|thats all/i.test(d.text || '')) return end();
    const s = u.kind && P.S[u.kind.id], t = P.TOPICS.find(x => (d.text || '').toLowerCase().includes(x.toLowerCase()));
    if (/ask my agent/i.test(d.text || '') || !s) return { state: 'write', say: 'Please write your question in one message. ' + up(nick(u)) + ' will get it with your policy number.' };
    if (!t) return { state: 'ok', say: 'Please tap the button and choose. To ask something else, choose *Ask my agent*.' };
    await save({ asked: u.asked + 1, read: [...new Set([...(u.read || []), t])] });
    if (u.asked > MANY) { const z = await end(); return { state: z.state, say: '*' + t + '*\n\n' + s.t[t] + '\n\n_From the sample contract. Your own contract decides._\n\n' + z.say }; }   // the desk's step can only go round so many times
    return { state: 'ok', say: '*' + t + '*\n\n' + s.t[t] + '\n\n_From the sample contract. Your own contract decides._\n\n*Anything else?*' };
  }
  const q = safe(d.text || '').slice(0, 900); if (!q) return { state: 'write', say: 'Please write your question in one message.' };   // question
  const ok = await pass(store, u, '💬 *Your client has a question*\n\n*' + safe(u.name) + '*, policy ' + safe(u.pol) + (u.kind && u.kind.name ? ', ' + u.kind.name : '') + ':\n\n_"' + q + '"_\n\n' + (u.read ? 'They have read about: ' + u.read.join(', ').toLowerCase() + '.\n\n' : '') + '*Your next step:* answer them from their own contract.', now, web);
  await save({ asked: u.asked + 1 });
  if (!web && u.asked > MANY) { const z = await end(); return { state: ok ? z.state : 'late-end', say: z.say }; }
  return { state: ok ? 'ok' : 'late', say: 'Thank you. ' + (ok ? up(nick(u)) + ' has your question.' : 'We will pass your question to ' + nick(u) + '.') + '\n\n*Anything else?* Tap the button and choose.' };
  async function end() {                                                           // one note to the agent, when there is something to say
    if (!u.told) await save({ told: await pass(store, u, wants(u, !!u.sent), now) });
    return { state: u.told ? 'end' : 'late-end', say: DONE(u) };
  }
}
const HOOK = /^https:\/\/hooks\.respond\.io\/workflows\/[A-Za-z0-9_-]+\/[A-Za-z0-9_-]+$/;
async function tell(hook, body) {
  try { return (await fetch(hook, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(6000) })).ok; } catch (e) { return false; }
}

/* ── the web page ──────────────────────────────────────────────────────── */
const ENDED = 'This link has ended. Please ask your agent for a new one.';
async function web(method, t, body, store, now) {
  const w = /^[a-f0-9]{48}$/.test(t) ? await store.get('w/' + t, { type: 'json' }) : null, c = w ? await store.get('c/' + w.code, { type: 'json' }) : null;
  const good = c && c.web === t && !c.used && c.until > now;
  if (method !== 'POST') return html(good ? PAGE.form(c.test, A.agent(c.agent), c.name ? { hi: first(c.name), name: safe(c.name), end: PAGE.NONE.test(c.pol) ? '' : safe(c.pol).split(/[, ]+/)[0].slice(-4), none: PAGE.NONE.test(c.pol) } : null) : PAGE.closed(ENDED));
  let j; try { j = JSON.parse(body); } catch (e) { return json({ state: 'error' }); }
  if (c && c.used && c.web === t && ['update', 'sample', 'question'].includes(j.do)) {   // after the form: their policy, for a day
    const x = await policy(store, { do: j.do, text: clean(j.text).slice(0, 900) }, now, async id => store.get('t/s-' + id, { type: 'arrayBuffer' }), t);
    return json(x);
  }
  if (!good) return json({ state: c && c.used ? 'used' : 'ended' });
  const d = { name: c.name || clean(j.name).slice(0, 120), pol: c.pol || clean(j.pol).slice(0, 120), note: clean(j.note).slice(0, 1500), test: c.test, who: c.who };
  if (!d.name || !d.pol) return json({ state: 'error' });
  for (let i = 0; i < 20; i++) {                                                   // only answers the page offers
    const q = PAGE.Q[i], v = j['a' + (i + 1)]; if (i < 12 && newcomer(d)) continue; if (!q.o.includes(v)) return json({ state: 'error' }); d['a' + (i + 1)] = v;
    if (q.f && v === 'Yes') { if (!q.f.o.includes(j[q.f.k])) return json({ state: 'error' }); d[q.f.k] = j[q.f.k]; }
  }
  if (!newcomer(d)) for (const [k, on] of [['p1', true], ['p2', BYHAND.includes(j.p1)], ['p3', BYHAND.includes(j.p1) && !/happy/i.test(j.p2)]]) if (on) { if (!PAGE.M[k].o.includes(j[k])) return json({ state: 'error' }); d[k] = j[k]; }
  if (!newcomer(d)) for (const k of ['w1', 'w2']) { if (!PAGE.M[k].o.includes(j[k])) return json({ state: 'error' }); d[k] = j[k]; }
  for (const k of ['m1', 'm3']) { if (!PAGE.M[k].o.includes(j[k])) return json({ state: 'error' }); d[k] = j[k]; }
  d.q_nt = d.note ? 'Yes, add a note' : 'Nothing to add';
  const blank = await store.get('t/sq', { type: 'arrayBuffer' }); if (!blank) return json({ state: 'error' });
  if (j.stage === 'preview') {                                                     // their own form, to check before they submit. Shown on the page, kept nowhere
    const bytes = await questionnaire(d, Buffer.from(blank), now, true), n = (await PDFDocument.load(bytes)).getPageCount();
    const { picks } = await show(store, d, bytes, n > 1 ? [0, 1] : [0], now), pages = [];
    for (const k of picks) { pages.push(Buffer.from(await store.get('f/' + k, { type: 'arrayBuffer' })).toString('base64')); await store.delete('f/' + k); }
    return json({ state: 'ok', pages });
  }
  const r = await finish(d, Buffer.from(blank), store, now, { code: w.code, c, page: t });
  return json({ state: r.state, next: !!r.next });                                                // the page never gets the file
}
const html = t => ({ statusCode: 200, headers: { ...HEAD, 'Content-Type': 'text/html; charset=utf-8', 'X-Frame-Options': 'DENY' }, body: t });

exports.handler = async function (event) {
  const h = event.headers || {}, host = String(h.host || h['x-forwarded-host'] || '').toLowerCase();
  const parts = String(event.path || '').split('/').filter(Boolean), at = parts.lastIndexOf('service-form');
  const what = parts[at + 1] || '', method = String(event.httpMethod || 'GET').toUpperCase(), now = Date.now();
  const preview = /^deploy-preview-\d+--[a-z0-9-]+\.netlify\.app$/.test(host);
  if (method === 'GET' && what === 'check') return plain(200, 'service-form ready' + (preview ? '; store ' + Object.keys(JSON.parse(Buffer.from(event.blobs || 'e30=', 'base64').toString('utf8'))).join(',') : ''));
  if (method === 'GET' && what === 'try' && preview) return { statusCode: 200, headers: { ...HEAD, 'Content-Type': 'text/html; charset=utf-8' }, body: TRY };
  if (what === 'look' && preview) {                                                // the client's page to try, on a test build only: made-up agent, a blank sheet for the form, nothing kept or sent
    if (method === 'GET') return html(PAGE.form(false, { name: 'Jane Test Agent', photo: '' }));
    const sheet = await PDFDocument.create(); sheet.addPage([612, 1008]).drawText('The filled form shows here', { x: 200, y: 500, size: 16 });
    return json(/"stage":"preview"/.test(event.isBase64Encoded ? Buffer.from(event.body || '', 'base64') : event.body || '') ? { state: 'ok', pages: (await picture(await sheet.save(), [0])).map(b => b.toString('base64')) } : { state: 'ok' });
  }
  let store;
  try { store = open(event, h, preview ? 'service-form-preview' : 'service-form'); } catch (e) { return plain(503, ''); }

  if ((method === 'GET' || method === 'HEAD') && what === 'f') {
    const t = (parts[at + 2] || '').replace(/\.(pdf|png)$/, ''); if (!/^[a-f0-9]{48}$/.test(t)) return plain(404, 'Not found');
    let f = null; try { f = await collect(store, t, method, now); } catch (e) { return plain(503, ''); }
    if (!f) return plain(404, 'Not found');
    return { statusCode: 200, isBase64Encoded: method === 'GET', body: method === 'GET' ? f.buf.toString('base64') : '',
      headers: { ...HEAD, 'Content-Type': /\.png$/.test(f.name) ? 'image/png' : 'application/pdf', 'Content-Length': String(f.buf.length), 'Content-Disposition': 'inline; filename="' + f.name + '"' } };
  }
  if (method === 'POST' && what === 'errand') {
    const t = parts[at + 2] || ''; if (!/^[a-f0-9]{48}$/.test(t)) return json({ ok: false });
    try { return json(await errand(store, t, now)); } catch (e) { return json({ ok: false }); }
  }
  const raw = event.isBase64Encoded ? Buffer.from(event.body || '', 'base64').toString('utf8') : event.body || '';
  const base = 'https://' + (preview ? host : 'factfind360.com');
  if (raw.length > 20000) return plain(413, '');
  if (what === 'w' && (method === 'GET' || method === 'POST')) {
    try { return await web(method, parts[at + 2] || '', raw, store, now); } catch (e) { console.error('service-form page', e && e.name, e && e.message); return method === 'POST' ? json({ state: 'error' }) : plain(503, 'Please try again in a minute.'); }
  }
  if (what === 'go' && method === 'GET') {                                         // the browser way in, from rickyrampersadbranch.com/service
    try {
      const { code, c, state } = await look(store, { text: 'SQ-' + (parts[at + 2] || ''), who: 'web' }, now);
      if (state !== 'ok') return html(PAGE.closed(state === 'other' ? 'You have already started on WhatsApp. Please carry on there, in your chat with us.' : state === 'unknown' ? 'We could not open that link. Please check it with your agent.' : ENDED));
      const page = c.web || token();
      if (!c.web) { await store.setJSON('c/' + code, { ...c, who: 'web', web: page }); await store.setJSON('w/' + page, { code }); }
      return { statusCode: 302, headers: { ...HEAD, Location: '/service-form/w/' + page }, body: '' };
    } catch (e) { return plain(503, 'Please try again in a minute.'); }
  }
  if (method !== 'POST') return plain(404, 'Not found');
  const key = String(h['x-desk-key'] || '').trim();
  if (!crypto.timingSafeEqual(sha(key), Buffer.from(T.KEY_HASH, 'hex'))) return plain(403, '');
  try {
    return json(await act(parse(raw), key, store, base, now));
  } catch (e) { console.error('service-form', e && e.name, e && e.message); return json({ state: 'error' }); }   // never the answers
};

/* A plain page to try the desk's requests with made-up answers. Served on a pull request's own preview address only. */
const TRY = String.raw`<!doctype html><meta name=robots content=noindex><title>Try service-form</title><h1>Try service-form (made-up clients only)</h1>
<label>Key <input id=k size=50></label><br><label>Request <textarea id=b rows=8 cols=90></textarea></label><br><button id=s>Send</button> <button id=a>Run every check</button><pre id=o></pre><a id=l></a><ol id=c></ol>
<script>const F=p=>'/service-form/f/'+p+'.pdf';s.onclick=async()=>{o.textContent='...';const r=await fetch('/service-form/do',{method:'POST',headers:{'Content-Type':'text/plain','x-desk-key':k.value},body:b.value});const t=await r.text();o.textContent=r.status+' '+t;try{const j=JSON.parse(t);if(j.pick){l.href=F(j.pick);l.textContent='Open the form (works once)'}}catch(e){}}
const ask=async(b,u)=>{const t=Date.now(),r=await fetch(u||'/service-form/do',{method:'POST',headers:u?{'Content-Type':'application/json'}:{'Content-Type':'application/x-www-form-urlencoded','x-desk-key':k.value},body:b});const j=await r.json();j.ms=Date.now()-t;return j};
const say=(w,ok,j)=>{const x=document.createElement('li');x.textContent=(ok?'PASS ':'FAIL ')+w+' '+(j&&j.ms?j.ms+'ms ':'')+(ok?'':JSON.stringify(j));if(j&&(j.url||j.pick)){const y=document.createElement('a');y.href=j.url||F(j.pick);y.textContent=j.url?' page':' form';x.append(y)}c.append(x)};
a.onclick=async()=>{c.textContent='';const A=['Yes','Yes','Yes','No','Yes','Every 6 months','Yes','Not sure','No','Yes','No','Not sure','No','Yes','Not sure','Yes','1 to 2 years ago','Yes','No','Yes'];
const ans=A.map((v,i)=>'[[a'+(i+1)+']]'+v).join(''),more='[[f2]]My beneficiary[[f5]]A claim'+ans,tail='[[pol]]1000000001[[name]]Jane "Test" Doe & Sons[[note]]Call after 4.\nIt\'s about the "blue" form \\ 100%';
let j=await ask('[[do]]make[[test]]1[[kind]]sq[[q_nt]]Yes, add a note'+more+tail);say('together questionnaire',j.state==='ok'&&j.pick,j);
j=await ask('[[do]]make[[test]]1[[kind]]pmar[[spec]]Yes[[pol]]1000000001[[name]]Jane Q Doe[[req]]Please comment on "readings"\nfrom 2024 & 2025.');say('PMAR',j.state==='ok'&&j.pick,j);
j=await ask(encodeURIComponent('[[do]]make[[test]]1[[kind]]pmar[[spec]]Yes[[pol]]1000000001[[name]]Jane Q Doe[[req]]Sent as a form: "readings" & 100% = all.')+'=');say('PMAR sent as a form',j.state==='ok'&&j.pick,j);
const G=p=>'/service-form/f/'+p+'.png',see=(w,j)=>{say(w,j.state==='ok'&&j.picks&&j.picks.length,j);for(const p of j.picks||[]){const im=new Image;im.src=G(p);im.width=420;c.append(im)}};
const med='[[have]]6,10,11[[rsn]]New policy or rider[[adq]]Add the date[[dcq]]Not chosen yet[[pol]]1000000001[[name]]Jane Marie Test Doe[[aname]]Ricky Rampersad[[ano]]A00427[[dob]]05/03/1985[[app]]15/12/2026';
j=await ask('[[do]]make[[kind]]med[[stage]]preview'+med);see('medical form preview',j);j=await ask('[[do]]make[[kind]]med'+med);say('medical form',j.state==='ok'&&j.pick,j);
j=await ask('[[do]]make[[kind]]sq[[stage]]preview[[q_nt]]Yes, add a note'+more+tail);see('questionnaire preview',j);
j=await ask('[[do]]make[[kind]]pmar[[stage]]preview[[spec]]Yes[[pol]]1000000001[[name]]Jane Q Doe[[req]]Please comment on the last two visits.[[aname]]Ricky Rampersad');see('PMAR preview',j);
const L=async t=>(await ask('[[do]]link[[test]]'+t+'[[agent]]111')).code,O=(q,w)=>ask('[[do]]open[[who]]'+w+'[[text]]Service questionnaire '+q);
let q=await L('1');j=await O(q,'222');say('new code opens',j.state==='ok'&&j.web,j);const web=j.web;j=await O(q,'333');say('someone else is refused',j.state==='other',j);j=await O(q,'222');say('same client may come back',j.state==='ok'&&j.web===web,j);
j=await ask('[[do]]done[[who]]222[[q_nt]]Nothing to add'+more+'[[text]]'+q+tail);say('answers on WhatsApp',j.state==='ok'&&j.agent==='111',j);j=await O(q,'222');say('code is ended after use',j.state==='used',j);
q=await L('1');await O(q,'222');j=await ask('[[do]]done[[who]]222[[q_nt]]Nothing to add'+more+tail);say('answers without the code',j.state==='ok'&&j.agent==='111',j);
let t=await(await fetch(web)).text();say('its web page is closed too',t.includes('has ended'));
q=await L('1');j=await O(q,'222');say('page to try by hand',!!j.web,{url:j.web});
q=await L('1');j=await O(q,'222');t=await(await fetch(j.web)).text();say('web page opens',t.includes('Twenty quick'));const d={name:'John Web',pol:'1000000002',note:''};A.forEach((v,i)=>d['a'+(i+1)]=v);d.f2='My premiums';d.f5='A payment';let r=await ask(JSON.stringify(d),j.web);say('answers on the web page',r.state==='ok'&&!r.pick&&!r.url,r);r=await ask(JSON.stringify(d),j.web);say('web page works once',r.state==='used',r);
q=await L('');j=await O(q,'111');say('agent is told it is for the client',j.state==='own',j);j=await O('SQ-ZZZZZZ','222');say('unknown code',j.state==='unknown',j);
r=await fetch('/service-form/do',{method:'POST',body:'[[do]]link[[agent]]111'});say('no key, no answer',r.status===403,{status:r.status});say('finished',true)}</script>`;

exports.internals = { policy, known, agentOf, questionnaire, docu, unseal, call, errand, parse, act, web, clean, flags, short, collect };   // for the test script only
