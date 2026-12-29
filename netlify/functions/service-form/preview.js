/**
 * preview: turns the filled form into a picture, so the agent sees the form itself in the chat before it is final.
 * PDFium draws the very same PDF that would be sent, so the picture can't differ from the form.
 */
const zlib = require('zlib');
const { PDFiumLibrary } = require('./pdfium.cjs');
const HEIGHT = 1600;                                         // what WhatsApp keeps of a tall picture
let lib = null;
const engine = () => lib || (lib = PDFiumLibrary.init({ wasmBinary: zlib.brotliDecompressSync(Buffer.from(require('./pdfium-wasm.js'), 'base64')) }).catch(e => { lib = null; throw e; }));

const crc = b => { const n = Buffer.alloc(4); n.writeUInt32BE(zlib.crc32 ? zlib.crc32(b) : slow(b)); return n; };
function slow(b) { let c = -1; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xEDB88320 : c >>> 1; } return (c ^ -1) >>> 0; }
function chunk(type, data) { const n = Buffer.alloc(4); n.writeUInt32BE(data.length); const t = Buffer.concat([Buffer.from(type), data]); return Buffer.concat([n, t, crc(t)]); }
/* 24-bit PNG. Each line is stored as its difference from the line above, which suits a page that is mostly white. */
function png({ data, width: w, height: h }) {
  const line = w * 3, raw = Buffer.alloc((line + 1) * h), up = Buffer.alloc(line);
  for (let y = 0, i = 0, o = 0; y < h; y++) {
    raw[o++] = 2;
    for (let x = 0; x < line; x += 3, i += 4) for (let k = 0; k < 3; k++) { const v = data[i + k]; raw[o++] = v - up[x + k]; up[x + k] = v; }
  }
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw, { level: 4 })), chunk('IEND', Buffer.alloc(0))]);
}
/* One picture per page asked for. */
module.exports = async function picture(pdf, pages) {
  const doc = await (await engine()).loadDocument(Buffer.from(pdf));
  try {
    const out = [];
    for (const n of pages) { const p = doc.getPage(n), { originalHeight } = p.getOriginalSize(); out.push(png(await p.render({ scale: HEIGHT / originalHeight, render: 'bitmap', renderFormFields: true }))); }
    return out;
  } finally { doc.destroy(); }
};
