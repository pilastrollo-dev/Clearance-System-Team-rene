// Sends a stored excuse letter to the browser. Access is checked by the route before this is called.
function sendPdf(res, f) {
  res.set({
    'Content-Type': 'application/pdf',
    'Content-Disposition': 'inline; filename="' + String(f.file_name).replace(/[^\w .()\-]/g, '_') + '"',
    'Content-Length': f.data.length,
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'private, no-store',
  });
  res.end(f.data);
}
module.exports = { sendPdf };
