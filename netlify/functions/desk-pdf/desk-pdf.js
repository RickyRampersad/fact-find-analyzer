/**
 * desk-pdf — hands the Insurance Advisor Desk's filled Guardian fact find (Version 2.0) to WhatsApp or to the
 * desk's email step, ONCE, from a random address that stops working after it is collected or after a few minutes.
 *
 * WHY (26 December 2026)
 *   Ricky Rampersad: the fact find is "confidential ... Only the client and the agent can access and open that",
 *   and "no link goes to the client". respond.io can only send a document it can collect from a web address, and
 *   Google Apps Script cannot hand out a PDF. So nothing is put in Drive with an open link: the FactFind360 script
 *   keeps the form's answers for a few minutes under a random one-time token, and this function, asked with that
 *   token, fetches them back from the script (which forgets them), fills the blank Guardian form, and returns the PDF.
 *
 * WHAT IT HOLDS
 *   Nothing. No key, no client data, no form. The blank form and the answers come from the FactFind360 script, and
 *   only while the token is unused and unexpired. A wrong, used or expired token gets 404.
 *
 * Address: https://factfind360.com/desk-pdf/<token>/<file name>.pdf   (netlify.toml sends /desk-pdf/* here)
 */
const { PDFDocument, StandardFonts, rgb, degrees } = require('./pdf-lib.min.js');

const SCRIPT = 'https://script.google.com/macros/s/AKfycbx776ORwmwhm2u4vx2YGQPC6bRR9gTQ-Y-Yc1up0FNGkCKGaQdet-APT1PJsrAxxJ3dsQ/exec';
const NAVY = rgb(0, 0.16, 0.45);
const HEAD = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

function notFound() { return { statusCode: 404, headers: { ...HEAD, 'Content-Type': 'text/plain' }, body: 'Not found' }; }

exports.handler = async function (event) {
  const parts = String(event.path || '').split('/').filter(Boolean);
  const at = parts.indexOf('desk-pdf');
  const token = at > -1 ? (parts[at + 1] || '') : '';
  // FactFind360's own check (deskStatus): says the function is live, touches no token and no answers.
  if (token === 'check' && parts.length === at + 2) return { statusCode: 200, headers: { ...HEAD, 'Content-Type': 'text/plain' }, body: 'desk-pdf ready' };
  if (!/^[A-Za-z0-9]{40,96}$/.test(token)) return notFound();
  const method = String(event.httpMethod || 'GET').toUpperCase();
  if (method === 'HEAD') return { statusCode: 200, headers: { ...HEAD, 'Content-Type': 'application/pdf' }, body: '' };  // a HEAD does not use the token up (Netlify may pass a HEAD on as a GET, so ADVISOR_DESK_PDF_PICKUPS can allow more than one collection)
  if (method !== 'GET') return { statusCode: 405, headers: HEAD, body: '' };

  let data;
  try {
    const h = event.headers || {};
    const res = await fetch(SCRIPT, {
      method: 'POST', redirect: 'follow',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ deskpdf: token, ua: String(h['user-agent'] || '').slice(0, 160) }).toString()
    });
    data = await res.json();
  } catch (e) { return { statusCode: 502, headers: HEAD, body: '' }; }
  if (!data || !data.ok || !data.form) return notFound();

  try {
    const bytes = await deskFill(data);
    const name = String(data.name || 'Fact-Find-draft.pdf').replace(/[^A-Za-z0-9 ._-]/g, '').slice(0, 90) || 'Fact-Find-draft.pdf';
    return {
      statusCode: 200, isBase64Encoded: true, body: Buffer.from(bytes).toString('base64'),
      headers: { ...HEAD, 'Content-Type': 'application/pdf', 'Content-Disposition': 'inline; filename="' + name + '"' }
    };
  } catch (e) { return { statusCode: 500, headers: HEAD, body: '' }; }
};

async function deskFill(data) {
  const doc = await PDFDocument.load(Buffer.from(data.form, 'base64'));
  const form = doc.getForm();
  const font = await doc.embedFont(StandardFonts.HelveticaBold);
  const fields = data.fields || {};
  for (const name of Object.keys(fields)) {
    const text = String(fields[name] == null ? '' : fields[name]).replace(/\r/g, '');
    if (!text) continue;
    let f; try { f = form.getTextField(name); } catch (e) { continue; }
    const w = f.acroField.getWidgets()[0];
    const r = w ? w.getRectangle() : { width: 200, height: 14 };
    const multi = f.isMultiline() || text.indexOf('\n') > -1 || r.height > 30;
    if (multi) { try { f.enableMultiline(); } catch (e) {} }
    try { f.setText(text); } catch (e) { continue; }                 // maxLength or the like: leave the box empty
    let size = multi ? 9 : 8;
    if (!multi) { while (size > 5 && font.widthOfTextAtSize(text, size) > r.width - 4) size -= 0.5; }
    else {
      const lines = text.split('\n').reduce((n, ln) => n + Math.max(1, Math.ceil(font.widthOfTextAtSize(ln, size) / Math.max(20, r.width - 6))), 0);
      while (size > 4.5 && lines * size * 1.2 > r.height) size -= 0.5;
    }
    try { f.setFontSize(size); f.updateAppearances(font); } catch (e) {}
  }
  for (const name of (data.checks || [])) { try { form.getCheckBox(String(name)).check(); } catch (e) {} }
  const tag = String(data.tag || '');
  for (const p of doc.getPages()) {
    const w = p.getWidth(), h = p.getHeight();
    p.drawText(tag + 'DRAFT PREVIEW', { x: w / 2 - 170, y: h / 2 - 60, size: 44, font, color: rgb(0.85, 0.15, 0.15), opacity: 0.16, rotate: degrees(35) });
    p.drawText('Draft preview from the Insurance Advisor Desk, Ricky Rampersad Branch. Not signed. Figures are for the advisor to confirm.',
      { x: 30, y: 10, size: 6.5, font, color: rgb(0.7, 0.1, 0.1) });
  }
  form.flatten();
  return doc.save();
}

exports.deskFill = deskFill;   // for the test script only
