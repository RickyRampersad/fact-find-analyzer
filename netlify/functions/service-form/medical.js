/**
 * medical: Guardian Life's Medical Evidence Request Form, 2025-11-278 Version 1.2, filled from the answers an agent gives in the chat.
 * Older versions are returned by Guardian, so only this blank is used. The signatures and their dates stay blank.
 */
const { PDFDocument, StandardFonts, rgb } = require('./pdf-lib.min.js');

/* What the agent taps (WhatsApp shows 20 characters) -> the form's own box, and its name on the form. */
const TESTS = {
  'Exam + 3 BP readings': [6, 'Medical Examination to include 3 Blood Pressure Readings'], 'Exam, pediatrician': [7, 'Medical Examination by Pediatrician'],
  'HIV antibody test': [8, 'H.I.V. Antibody Test'], 'LBLPR, limited blood': [9, 'LBLPR, Limited Blood Profile'], 'FBLPR, full blood': [10, 'FBLPR, Full Blood Profile'],
  'Urinalysis': [11, 'Microscopic Urinalysis'], 'ECG, resting': [12, 'Electrocardiogram (Resting)'], 'ECG, stress': [13, 'Electrocardiogram (Stress)'],
  'Urine nicotine': [14, 'Urine Nicotine Test'], 'Urine cocaine': [15, 'Urine Cocaine Test'], '2hr oral glucose': [16, '2hr Oral Glucose Blood Test'],
  'Lipid profile': [17, 'Lipid Profile'], 'HBA1C': [18, 'Glycosylated Haemoglobin (HBA1C)'], '3 BP readings only': [19, '3 Blood Pressure Readings'],
  'PSA': [20, 'PSA'], 'HB electrophoresis': [21, 'HB Electrophoresis'], 'Other test': [22, 'Other'],
};
const REASONS = { 'New policy or rider': 1, 'Policy review': 2, 'Reinstatement': 3, 'Policy increase': 4, 'Other': 5 };
const NAMES = Object.fromEntries(Object.values(TESTS));

/* Names and numbers only, as already published in this site's own agent list (ffproject.html). */
const AGENTS = { 'ricky rampersad': 'A00427', 'narissa mohammed': 'A01066', 'premchand dookran': 'A03522', 'akaash kalladeen': 'A06869', 'joy barbara sammah': 'A07347', 'joy sammah': 'A07347',
  'faizal mohammed': 'A07350', 'meera persad khan': 'A08413', 'petra chadee': 'A09088', 'gary sookdeo': 'A09281', 'randolph gonzales': 'A09311', 'neil ramnanan': 'A10024', 'dhalina heeraman': 'A10338',
  'varun seegolam': 'A10428', 'anthony simmons': 'A10934', 'darryl manick': 'A11238', 'tricia baksh': 'A11801', 'malcolm sooknanan': 'A12001', 'chris badaloo': 'A12173', 'fawwaz mohamed': 'A12397',
  'stephanie rajkumar': 'A12408', 'john boodhoo': 'A12530', 'jamil khan': 'A12663', 'crystal fraser': 'A13063', 'alyssa joseph': 'A13088', 'naila samuel': 'A13617', 'daniel bhagwandas': 'A13682',
  'felicia rampersad': 'A13710', 'rajiv soodoo': 'A14158' };
const agentNumber = n => AGENTS[String(n || '').toLowerCase().replace(/[\s-]+/g, ' ').trim()] || '';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
/* Day first, the way the form asks for it. Anything unclear is asked again, never guessed. */
function date(s, now) {
  s = String(s || '').trim().toLowerCase(); let m = /^(\d{1,2})\s*[\/.\- ]\s*(\d{1,2})\s*[\/.\- ]\s*(\d{4})$/.exec(s) || /^(\d{2})(\d{2})(\d{4})$/.exec(s), mo = m && +m[2];
  if (!m && (m = /^(\d{1,2})(?:st|nd|rd|th)?[\s\-\/]*(?:of\s+)?([a-z]{3,9})\.?,?[\s\-\/]*(\d{4})$/.exec(s))) mo = MONTHS.indexOf(m[2].slice(0, 3)) + 1;
  if (!m || !mo) return null;
  const d = new Date(Date.UTC(+m[3], mo - 1, +m[1]));
  if (d.getUTCFullYear() !== +m[3] || d.getUTCMonth() !== mo - 1 || d.getUTCDate() !== +m[1] || +m[3] < 1900 || d.getTime() > now) return null;
  return [String(+m[1]).padStart(2, '0'), String(mo).padStart(2, '0'), m[3]];
}

/* One more tap on the list. A second tap on the same test takes it off. Nothing is kept here: the desk sends back what it was given. */
function tests(d) {
  const have = (d.have || '').split(',').map(Number).filter(n => NAMES[n]), n = (+d.n || 0) + 1;
  const tap = d.ta === 'More tests' ? d.tb : d.ta, t = TESTS[tap] && TESTS[tap][0];
  if (t) { const i = have.indexOf(t); if (i < 0) have.push(t); else if (t !== 22) have.splice(i, 1); }
  have.sort((a, b) => a - b);
  const next = have.length && (d.ta === "That's all" || n >= 10) ? 'go' : 'list';      // the desk can go round its list ten times
  return { state: next, have: have.join(','), n: String(n), list: have.length ? have.map(x => '• ' + (x === 22 ? 'Other: ' + (d.tother || '').replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 24) : NAMES[x])).join('\n') : 'Nothing yet' };
}

/* "Surname, First Middle", or the usual order. Small words before a surname stay with it. */
function split(name) {
  const c = name.split(','); if (c.length === 2 && c[0].trim() && c[1].trim()) { const w = c[1].trim().split(' '); return { first: w[0], mid: w.slice(1).join(' '), sur: c[0].trim() }; }
  const w = name.replace(/,/g, ' ').split(' ').filter(Boolean); if (w.length < 2) return { first: w[0] || '', mid: '', sur: '' };
  let k = w.length - 1; while (k > 1 && /^(de|da|del|della|di|do|dos|du|la|le|van|von|der|den|st\.?|bin|al|el|ter)$/i.test(w[k - 1])) k--;
  return { first: w[0], mid: w.slice(1, k).join(' '), sur: w.slice(k).join(' ') };
}
/* The answers in words, for when no picture can be shown. */
function summary(d, now) {
  const say = s => String(s || '').replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim(), when = s => { const t = date(s, now); return t ? t.join('/') : 'left blank'; }, list = tests({ ...d, ta: '', tb: '', n: '' }).list;
  return ['Client: *' + say(d.name) + '*', 'Policy number: *' + say(d.pol) + '*', 'Date of birth: *' + when(d.dob) + '*', 'Reason: *' + say(d.rsn === 'Other' ? d.rother : d.rsn) + '*',
    'Application date: *' + (d.adq === 'Add the date' ? when(d.app) : 'left blank') + '*', 'Doctor or lab: *' + (d.dcq === 'Add the name' ? say(d.doctor) : 'left blank') + '*'].concat(maiden(d) ? ['Maiden name: *' + say(d.maiden) + '*'] : [], '', '*Tests:*', list).join('\n');
}
const maiden = d => d.maiden && !/^(none|no|n\/a|-)$/i.test(d.maiden) ? d.maiden : '';
const up = s => String(s || '').toUpperCase();

/* The button is not a normal field in Guardian's file, so its place on the page and in the form are both taken out by hand,
   and its printed box is covered. */
function noReset(pdf) {
  const { PDFName } = require('./pdf-lib.min.js'), T = PDFName.of('T'), isIt = o => { const t = o && o.get && o.lookup(T); return !!t && t.decodeText() === 'Button2'; };
  const lists = pdf.getPages().map(p => p.node.Annots()); lists.push(pdf.getForm().acroForm.dict.lookup(PDFName.of('Fields')));
  for (const a of lists) if (a) for (let i = a.size() - 1; i >= 0; i--) if (isIt(a.lookup(i))) a.remove(i);
  pdf.getPage(0).drawRectangle({ x: 232, y: 13, width: 83, height: 28, color: rgb(1, 1, 1) });       // its box and words are printed on the page as well
}
async function fill(d, blank, now) {
  const pdf = await PDFDocument.load(blank), f = pdf.getForm(), font = await pdf.embedFont(StandardFonts.Helvetica);
  const set = (n, s, size) => { if (!s) return; const t = f.getTextField(n), max = t.getMaxLength(); if (size) t.setFontSize(size); t.setText(max ? up(s).slice(0, max) : up(s)); t.updateAppearances(font); };
  const tick = n => { const c = f.getCheckBox('Check Box ' + n); c.check(); c.defaultUpdateAppearances(); };     // Guardian's blank has no mark in its own ticked box
  const day = (a, b, c, s) => { const t = date(s, now); if (t) { set(a, t[0]); set(b, t[1]); set(c, t[2]); } };
  const name = split(d.name), pol = (/\d{5,10}/.exec(d.pol.replace(/[\s-]/g, '')) || [''])[0];
  set('Policy Number', pol); set('Agent Name', (d.aname || '').slice(0, 40), 9); set('Agent Number', ((d.ano || '').match(/[A-Za-z]?\d{3,6}/) || [''])[0] || agentNumber(d.aname)); set('Branch Name', 'Ricky Rampersad Branch', 9);
  set('First Name', name.first.slice(0, 27)); set('Middle Names', name.mid.slice(0, 27)); set('Surname', name.sur.slice(0, 27)); set('Maiden Name', maiden(d).slice(0, 27));
  day('Day', 'Month', 'Year', d.dob); if (d.adq === 'Add the date') day('Day 2', 'Month 2', 'Year 2', d.app);
  const r = REASONS[d.rsn]; if (r) tick(r); if (r === 5) set('Text1', (d.rother || '').slice(0, 30), 8);
  for (const t of (d.have || '').split(',').map(Number)) if (NAMES[t]) { tick(t); if (t === 22) set('Text Field 3', (d.tother || '').slice(0, 24), 8); }
  if (d.dcq === 'Add the name') set('Text Field 2', (d.doctor || '').slice(0, 70), 9);
  noReset(pdf);                                                        // Guardian's own "reset" button would empty the form, and would print on it
  pdf.setTitle('Medical Evidence Request Form'); return pdf.save({ updateFieldAppearances: false });
}
module.exports = { TESTS, REASONS, agentNumber, date, tests, split, summary, fill };
