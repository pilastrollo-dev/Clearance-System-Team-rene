// Student pays the office's e-wallet (GCash / Maya) and reports the reference number; the OFFICE verifies it in its own wallet.
// Nothing here moves money. A payment only counts once office staff confirm it.
const Users = require('../models/users');
const Payments = require('../models/payments');
const Notify = require('../models/notifications');
const Audit = require('../models/audit');
const { pesos } = require('../lib/money');

const METHODS = ['gcash', 'maya'];
const canVerify = (u) => !!Payments.scope(u);
const normRef = (s) => String(s || '').trim().toUpperCase().replace(/\s+/g, '');

async function submit({ student, chargeId, method, walletRef, ip }) {
  const c = await Payments.chargeOwned(chargeId, student.id);
  if (!c) return { ok: false, notFound: true };
  const errors = {};
  if (c.request_status !== 'in_progress') errors._form = 'This clearance is no longer in progress.';
  else if (c.status !== 'unpaid') errors._form = c.status === 'pending' ? 'Your payment for this fee is already waiting for the office to verify it.' : 'This fee is already ' + c.status + '.';
  const wallets = await Payments.walletsFor(c.office_code);
  if (!METHODS.includes(method) || !wallets.some((w) => w.method === method)) errors.method = 'Choose how you paid (GCash or Maya).';
  const ref = normRef(walletRef);
  if (!/^[A-Z0-9-]{6,30}$/.test(ref)) errors.wallet_ref = 'Type the reference number from your e-wallet receipt (6–30 letters or digits).';
  if (Object.keys(errors).length) return { ok: false, errors, charge: c };

  const r = await Payments.submitPayment({ chargeId: c.id, studentId: student.id, method, walletRef: ref });
  if (r.error === 'duplicate') return { ok: false, errors: { wallet_ref: 'That reference number was already submitted. Each receipt can be used only once.' }, charge: c };
  if (r.error) return { ok: false, errors: { _form: 'This fee can no longer be paid.' }, charge: c };

  await Audit.write({ actor: student, action: 'payment_submitted', entity: 'payment', entityId: r.paymentId, requestId: c.request_id, details: c.description + ' ' + pesos(c.amount_cents) + ' ' + method + ' ' + ref, ip });
  const staff = await Users.recipientsFor({ office_code: c.office_code, student_college: c.student_college });
  await Notify.addMany(staff, 'Payment to verify', c.given_name + ' ' + c.family_name + ' paid ' + pesos(c.amount_cents) + ' (' + c.description + ') by ' + (method === 'gcash' ? 'GCash' : 'Maya') + ', ref ' + ref + '. Check your wallet and confirm.', '/staff/payments/' + r.paymentId, c.request_id);
  await Notify.add(student.id, 'Payment sent for verification', c.office_name + ' will check your ' + pesos(c.amount_cents) + ' payment. You will be notified.', '/student/clearances/' + c.request_id, c.request_id);
  return { ok: true, paymentId: r.paymentId, requestId: c.request_id };
}

async function decide({ user, paymentId, confirm, reason, ip }) {
  if (!canVerify(user)) return { ok: false, forbidden: true };
  const why = String(reason || '').trim();
  if (!confirm && why.length < 5) return { ok: false, errors: { reason: 'Tell the student why (at least 5 characters), for example: reference not found in our wallet.' } };
  const out = await Payments.decidePayment({ paymentId, user, confirm, reason: why, ip });
  if (out.notFound || out.forbidden) return { ok: false, notFound: true };
  if (out.error) return { ok: false, errors: { _form: out.error } };
  const link = '/student/clearances/' + out.requestId;
  if (confirm) await Notify.add(out.studentId, 'Payment confirmed', 'Your payment was verified. Receipt ' + out.receipt + '. The office can now clear you.', link, out.requestId);
  else await Notify.add(out.studentId, 'Payment not accepted', 'Reason: ' + why + ' Please pay again and send the correct reference number.', link, out.requestId);
  return { ok: true, message: confirm ? 'Payment confirmed. Receipt ' + out.receipt + '.' : 'Payment rejected. The student was told why.' };
}

async function waive({ user, chargeId, reason, ip }) {
  if (!canVerify(user)) return { ok: false, forbidden: true };
  const why = String(reason || '').trim();
  if (why.length < 5) return { ok: false, errors: { waive_reason: 'Give a reason for waiving (at least 5 characters).' } };
  const out = await Payments.waiveCharge({ chargeId, user, reason: why, ip });
  if (out.notFound || out.forbidden) return { ok: false, notFound: true };
  if (out.error) return { ok: false, errors: { waive_reason: out.error } };
  await Notify.add(out.charge.student_id, 'Fee waived', out.charge.description + ' (' + pesos(out.charge.amount_cents) + ') was waived. Reason: ' + why, '/student/clearances/' + out.charge.request_id, out.charge.request_id);
  return { ok: true, message: 'Fee waived. The student was told.' };
}

module.exports = { METHODS, canVerify, normRef, submit, decide, waive };
