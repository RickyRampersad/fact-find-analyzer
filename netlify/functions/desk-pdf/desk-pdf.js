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
const { PDFDocument, StandardFonts, TextAlignment, rgb, degrees } = require('./pdf-lib.min.js');
const { getStore, connectLambda } = require('./netlify-blobs.cjs');   // @netlify/blobs 8.2.0, bundled into one file

/* READY COPY (26 Dec 2026): WhatsApp checks the address before it collects the file and gives up on a slow answer,
   so the FactFind360 script first POSTs to the same address. This fills the form once and keeps the PDF in the site's
   private blob store, under the random token, for SERVE_SECONDS and SERVE_TIMES collections. Then WhatsApp's GETs are
   answered at once, with the file's length. Nothing else can list or reach the store; the copy is deleted when used up. */
const SERVE_SECONDS = 300, SERVE_TIMES = 3;

const SCRIPT = 'https://script.google.com/macros/s/AKfycbx776ORwmwhm2u4vx2YGQPC6bRR9gTQ-Y-Yc1up0FNGkCKGaQdet-APT1PJsrAxxJ3dsQ/exec';
const NAVY = rgb(0, 0.16, 0.45);
/* Typed answers (26 Dec 2026, Ricky): dark blue, so they stand apart from the printed black and still read in black and white,
   and lined up on the left of each box. */
const INK = '0.122 0.31 0.847 rg';   // royal blue #1F4FD8, like a blue pen (Ricky, 26 Dec: "a lot more brighter")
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
  let store = null;
  try { connectLambda(event); store = getStore('desk-pdf'); } catch (e) { store = null; }

  if (method === 'GET' || method === 'HEAD') {
    const ready = store ? await serveReady(store, token, method) : null;
    if (ready) return ready;
  }
  if (method !== 'GET' && method !== 'POST') return { statusCode: 405, headers: HEAD, body: '' };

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
    if (method === 'POST') {                                   // the script getting a ready copy for WhatsApp
      if (!store) return { statusCode: 503, headers: HEAD, body: '' };
      await sweep(store);                                      // first remove any copy past its time
      try { await store.set(token, Buffer.from(bytes), { metadata: { name: name, left: SERVE_TIMES, until: Date.now() + SERVE_SECONDS * 1000 } }); }
      catch (e) { return { statusCode: 503, headers: { ...HEAD, 'Content-Type': 'text/plain' }, body: 'store: ' + String(e && e.message || e).slice(0, 200) }; }
      return { statusCode: 200, headers: { ...HEAD, 'Content-Type': 'application/json' }, body: JSON.stringify({ ok: true, bytes: bytes.length }) };
    }
    return pdfResponse(Buffer.from(bytes), name);
  } catch (e) { return { statusCode: 500, headers: HEAD, body: '' }; }
};

function pdfResponse(buf, name, head) {
  return {
    statusCode: 200, isBase64Encoded: !head, body: head ? '' : buf.toString('base64'),
    headers: { ...HEAD, 'Cache-Control': 'no-store, no-transform', 'Content-Type': 'application/pdf', 'Content-Length': String(buf.length),
               'Content-Disposition': 'inline; filename="' + name + '"' }
  };
}

/* Deletes every ready copy whose time is up, so nothing outlives its few minutes even if nobody asks for it again. */
async function sweep(store) {
  try {
    const { blobs } = await store.list();
    for (const b of blobs || []) {
      try { const m = await store.getMetadata(b.key); if (!m || !(m.metadata && m.metadata.until > Date.now())) await store.delete(b.key); } catch (e) {}
    }
  } catch (e) {}
}

async function serveReady(store, token, method) {
  let got;
  try { got = await store.getWithMetadata(token, { type: 'arrayBuffer' }); } catch (e) { return null; }
  if (!got || !got.data) return null;
  const meta = got.metadata || {};
  if (!(meta.until > Date.now()) || !(meta.left > 0)) { try { await store.delete(token); } catch (e) {} return notFound(); }
  const buf = Buffer.from(got.data);
  const left = meta.left - 1;
  try { if (left > 0) await store.set(token, buf, { metadata: { ...meta, left: left } }); else await store.delete(token); } catch (e) {}
  return pdfResponse(buf, meta.name || 'Fact-Find-draft.pdf', method === 'HEAD');
}

/* ADVISOR-ONLY ADDENDUM (26 Dec 2026, Ricky): the desk's working notes, figures explained and what is still to collect.
   For the agent and the agent's direct manager only; the script never puts it in anything sent to a client. */
async function deskAddendum(data) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica), bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const W = 612, H = 792, M = 50, size = 10, lead = 14;
  let page = doc.addPage([W, H]), y = H - M;
  const line = (text, f, sz, color) => {
    if (y < M + 30) { page = doc.addPage([W, H]); y = H - M; }
    page.drawText(text, { x: M, y, size: sz, font: f, color: color || rgb(0.1, 0.1, 0.1) }); y -= sz + 4;
  };
  const wrap = (text, f, sz) => {
    const out = []; let cur = '';
    for (const word of String(text).split(/\s+/)) {
      const t = cur ? cur + ' ' + word : word;
      if (f.widthOfTextAtSize(t, sz) > W - 2 * M && cur) { out.push(cur); cur = word; } else cur = t;
    }
    if (cur) out.push(cur); return out;
  };
  line(String(data.tag || '') + 'ADVISOR-ONLY ADDENDUM', bold, 14, NAVY);
  line('For the agent and the agent\'s direct manager. Never sent to the client or attached to the DocuSign copy.', font, 8.5, rgb(0.7, 0.1, 0.1));
  y -= 6;
  for (const block of (data.addendum || [])) {
    const text = String(block || '').replace(/[^\x20-\x7E\u00A0-\u00FF\u2013\u2014\u2018\u2019\u201C\u201D\u2022]/g, '');
    if (!text.trim()) { y -= 6; continue; }
    const head = /^#\s*/.test(text);
    for (const ln of wrap(text.replace(/^#\s*/, ''), head ? bold : font, head ? 11 : size)) line(ln, head ? bold : font, head ? 11 : size, head ? NAVY : null);
    y -= head ? 2 : 3;
  }
  return doc.save();
}

async function deskFill(data) {
  if (data.addendum) return deskAddendum(data);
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
    try {
      f.setAlignment(TextAlignment.Left);
      f.setFontSize(size);
      const da = String(f.acroField.getDefaultAppearance() || '/Helv ' + size + ' Tf');
      f.acroField.setDefaultAppearance(da.replace(/[\d.\s]+(?:rg|g|k)\b/g, ' ').replace(/\s+/g, ' ').trim() + ' ' + INK);
      f.updateAppearances(font);
    } catch (e) {}
  }
  for (const name of (data.checks || [])) {
    try {
      const cb = form.getCheckBox(String(name));
      for (const w of cb.acroField.getWidgets()) w.setDefaultAppearance('/ZaDb 0 Tf ' + INK);   // the tick in the same blue
      cb.check();
      cb.updateAppearances();
    } catch (e) { try { form.getCheckBox(String(name)).check(); } catch (e2) {} }
  }
  const tag = String(data.tag || '');
  if (data.final) {
    /* the copy for DocuSign, made only after the client approves: no draft marks (a TEST copy says so, small, at the foot) */
    if (tag) for (const p of doc.getPages()) p.drawText('TEST COPY: not for a real client.', { x: 30, y: 10, size: 6.5, font, color: rgb(0.7, 0.1, 0.1) });
    form.flatten();
    return doc.save();
  }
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
