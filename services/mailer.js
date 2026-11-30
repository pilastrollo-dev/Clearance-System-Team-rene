// Sends the temporary password of a new account to the person's e-mail address.
// It talks to an e-mail service over HTTPS (Brevo or Resend), because free hosting such as Render blocks normal SMTP ports.
// MAIL_PROVIDER=off  (default) -> nothing is sent; the admin screens show the password instead, exactly as before.
// MAIL_PROVIDER=console        -> prints the e-mail in the terminal (for trying it on your own computer; shows the password there).
const cfg = require('../config');

const enabled = () => {
  const m = cfg.MAIL;
  if (m.provider === 'console') return true;
  return (m.provider === 'brevo' || m.provider === 'resend') && !!m.apiKey && !!m.from;
};

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function tempPasswordMessage({ name, email, password, reset }) {
  const url = cfg.APP_URL;
  const subject = (reset ? 'Your new temporary password' : 'Your account') + ' · CSPC Digital Clearance';
  const intro = reset ? 'An administrator reset your password.' : 'An account was created for you in the CSPC Digital Clearance system.';
  const text = [
    'Hello ' + name + ',', '', intro, '',
    'Log in at: ' + url, 'Email: ' + email, 'Temporary password: ' + password, '',
    'You will be asked to choose your own password the first time you log in. Do not share this password with anyone.', '',
    'If you did not expect this message, you can ignore it.', '', '— CSPC Digital Clearance',
  ].join('\n');
  const html = '<div style="font-family:Arial,sans-serif;max-width:520px;color:#1a2233">' +
    '<h2 style="color:#0b1f4b;margin:0 0 .6em">CSPC Digital Clearance</h2>' +
    '<p>Hello ' + esc(name) + ',</p><p>' + esc(intro) + '</p>' +
    '<table style="border-collapse:collapse;margin:1em 0"><tr><td style="padding:.3em 1em .3em 0;color:#5b6578">Log in</td><td><a href="' + esc(url) + '">' + esc(url) + '</a></td></tr>' +
    '<tr><td style="padding:.3em 1em .3em 0;color:#5b6578">Email</td><td>' + esc(email) + '</td></tr>' +
    '<tr><td style="padding:.3em 1em .3em 0;color:#5b6578">Temporary password</td><td><code style="font-size:1.1em;background:#f0f5ff;padding:.2em .5em;border-radius:6px">' + esc(password) + '</code></td></tr></table>' +
    '<p>You will be asked to choose your own password the first time you log in. Do not share this password with anyone.</p>' +
    '<p style="color:#5b6578;font-size:.9em">If you did not expect this message, you can ignore it.</p></div>';
  return { subject, text, html };
}

// -> { ok: true } | { ok: false, error }   (never throws, never includes the password in the error)
async function send({ to, toName, subject, text, html }) {
  const m = cfg.MAIL;
  if (!enabled()) return { ok: false, error: 'E-mail sending is not set up' };
  if (m.provider === 'console') { console.log('\n[mail → console] To: ' + to + '\nSubject: ' + subject + '\n' + text + '\n'); return { ok: true }; }
  try {
    let res;
    if (m.provider === 'brevo') {
      res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { 'api-key': m.apiKey, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ sender: { name: m.fromName, email: m.from }, to: [{ email: to, name: toName || to }], subject, htmlContent: html, textContent: text }),
      });
    } else {
      res = await fetch('https://api.resend.com/emails', {
        method: 'POST', signal: AbortSignal.timeout(10000),
        headers: { Authorization: 'Bearer ' + m.apiKey, 'content-type': 'application/json' },
        body: JSON.stringify({ from: m.fromName + ' <' + m.from + '>', to: [to], subject, html, text }),
      });
    }
    if (res.ok) return { ok: true };
    let why = '';
    try { const j = await res.json(); why = String(j.message || j.error || '').slice(0, 120); } catch (e) { /* no body */ }
    return { ok: false, error: 'The e-mail service refused it (' + res.status + (why ? ': ' + why : '') + ')' };
  } catch (e) {
    return { ok: false, error: e.name === 'TimeoutError' ? 'The e-mail service did not answer in time' : 'Could not reach the e-mail service' };
  }
}

const sendTempPassword = ({ to, name, password, reset = false }) => send({ to, toName: name, ...tempPasswordMessage({ name, email: to, password, reset }) });

// Several at once (a few in parallel so 500 accounts do not take minutes). Results come back in the same order.
async function sendTempPasswords(items, parallel = 8) {
  const out = new Array(items.length);
  let next = 0;
  async function worker() { while (next < items.length) { const i = next++; out[i] = await sendTempPassword(items[i]); } }
  await Promise.all(Array.from({ length: Math.min(parallel, items.length) }, worker));
  return out;
}

module.exports = { enabled, send, sendTempPassword, sendTempPasswords, tempPasswordMessage };
