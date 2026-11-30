// Validation of an excuse letter (PDF) sent by the student as a base64 data URL.
// Only real PDFs are accepted (the first bytes must be "%PDF-"); the file is stored in the database and never executed.
const MAX_BYTES = 2 * 1024 * 1024;   // 2 MB

function cleanName(n) {
  let s = String(n || '').split(/[\\/]/).pop().replace(/[^\w .()\-]+/g, '').trim().slice(0, 90);
  if (!s) s = 'excuse-letter';
  return /\.pdf$/i.test(s) ? s : s + '.pdf';
}

// -> { ok:true, buffer, name, size } | { ok:false, error }
function parseLetter(dataUrl, fileName) {
  if (typeof dataUrl !== 'string' || !dataUrl) return { ok: false, error: 'Attach your excuse letter as a PDF file.' };
  const m = /^data:application\/pdf;base64,([A-Za-z0-9+/]+={0,2})$/.exec(dataUrl);
  if (!m) return { ok: false, error: 'The excuse letter must be a PDF file.' };
  const buf = Buffer.from(m[1], 'base64');
  if (buf.length > MAX_BYTES) return { ok: false, error: 'The PDF is too large (maximum 2 MB).' };
  if (buf.length < 100 || buf.slice(0, 5).toString('latin1') !== '%PDF-') return { ok: false, error: 'That file is not a real PDF.' };
  return { ok: true, buffer: buf, name: cleanName(fileName), size: buf.length };
}

module.exports = { MAX_BYTES, parseLetter, cleanName };
