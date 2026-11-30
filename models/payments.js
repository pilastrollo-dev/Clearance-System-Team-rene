const { db } = require('../db');
const Audit = require('./audit');
const { COLLEGE_SIGNERS } = require('../lib/offices');

// Which payments / charges may this office user see? Enforced in SQL. (Instructors, students, admins and Dept. Heads never verify.)
function scope(user) {
  if (!user || user.role !== 'staff' || !user.office_code || user.office_code === 'DEPT') return null;
  if (COLLEGE_SIGNERS.includes(user.office_code)) return { sql: 'a.office_code = ? AND s.college = ?', params: [user.office_code, user.college] };
  return { sql: 'a.office_code = ?', params: [user.office_code] };
}

// ---------- fees and wallets (admin) ----------
async function listFees() {
  const [r] = await db.query('SELECT f.id, f.office_code, f.name, f.amount_cents, f.is_active, f.is_sample, o.name AS office_name FROM fees f JOIN offices o ON o.code = f.office_code ORDER BY o.name, f.name');
  return r;
}
async function findFee(id) { const [r] = await db.query('SELECT id, office_code, name, amount_cents, is_active FROM fees WHERE id = ?', [id]); return r[0]; }
async function createFee(f) { await db.query('INSERT INTO fees (office_code, name, amount_cents) VALUES (?,?,?)', [f.office_code, f.name, f.amount_cents]); }
async function updateFee(id, f) { const [r] = await db.query('UPDATE fees SET name = ?, amount_cents = ?, is_active = ? WHERE id = ?', [f.name, f.amount_cents, f.is_active ? 1 : 0, id]); return r.affectedRows === 1; }
async function activeFeesForOffices(codes) {
  if (!codes.length) return [];
  const [r] = await db.query('SELECT id, office_code, name, amount_cents FROM fees WHERE is_active = 1 AND office_code IN (?)', [codes]);
  return r;
}
async function listWallets() {
  const [r] = await db.query('SELECT w.id, w.office_code, w.method, w.account_name, w.account_number, w.instructions, (w.qr_image IS NOT NULL) AS has_qr, w.is_active, o.name AS office_name FROM office_wallets w JOIN offices o ON o.code = w.office_code ORDER BY o.name, w.method');
  return r;
}
async function saveWallet(w) {
  await db.query(
    'INSERT INTO office_wallets (office_code, method, account_name, account_number, instructions, qr_image) VALUES (?,?,?,?,?,?) ' +
    'ON DUPLICATE KEY UPDATE account_name = VALUES(account_name), account_number = VALUES(account_number), instructions = VALUES(instructions), qr_image = COALESCE(VALUES(qr_image), qr_image), is_active = 1',
    [w.office_code, w.method, w.account_name, w.account_number, w.instructions, w.qr_image]);
}
async function toggleWallet(id) { await db.query('UPDATE office_wallets SET is_active = 1 - is_active WHERE id = ?', [id]); }
async function walletsFor(officeCode) {
  const [r] = await db.query('SELECT method, account_name, account_number, instructions, qr_image FROM office_wallets WHERE office_code = ? AND is_active = 1 ORDER BY method', [officeCode]);
  return r;
}

// ---------- charges ----------
const CHARGE_SELECT =
  'SELECT c.id, c.request_id, c.approval_id, c.description, c.amount_cents, c.status, c.waive_reason, a.office_code, o.name AS office_name, ' +
  'p.id AS payment_id, p.status AS pay_status, p.reject_reason, p.receipt_no ' +
  'FROM charges c JOIN approvals a ON a.id = c.approval_id LEFT JOIN offices o ON o.code = a.office_code ' +
  'LEFT JOIN payments p ON p.id = (SELECT MAX(p2.id) FROM payments p2 WHERE p2.charge_id = c.id) ';
async function chargesForRequest(requestId) { const [r] = await db.query(CHARGE_SELECT + 'WHERE c.request_id = ? ORDER BY c.id', [requestId]); return r; }
async function chargesForApproval(approvalId) { const [r] = await db.query(CHARGE_SELECT + 'WHERE c.approval_id = ? ORDER BY c.id', [approvalId]); return r; }

async function chargeOwned(id, studentId) {
  const [r] = await db.query(
    'SELECT c.id, c.request_id, c.description, c.amount_cents, c.status, a.office_code, o.name AS office_name, r.reference_no, r.status AS request_status, s.college AS student_college, s.given_name, s.family_name ' +
    'FROM charges c JOIN approvals a ON a.id = c.approval_id JOIN clearance_requests r ON r.id = c.request_id JOIN users s ON s.id = r.student_id LEFT JOIN offices o ON o.code = a.office_code ' +
    'WHERE c.id = ? AND r.student_id = ?', [id, studentId]);
  return r[0];
}

// The student reports a payment. The row is locked so a double click cannot create two payments for one charge.
async function submitPayment({ chargeId, studentId, method, walletRef }) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[c]] = await conn.query('SELECT c.id, c.amount_cents, c.status, r.status AS request_status FROM charges c JOIN clearance_requests r ON r.id = c.request_id WHERE c.id = ? AND r.student_id = ? FOR UPDATE', [chargeId, studentId]);
    if (!c) { await conn.rollback(); return { error: 'notfound' }; }
    if (c.status !== 'unpaid' || c.request_status !== 'in_progress') { await conn.rollback(); return { error: 'state' }; }
    let ins;
    try { [ins] = await conn.query('INSERT INTO payments (charge_id, student_id, method, wallet_ref, amount_cents, submitted_at) VALUES (?,?,?,?,?,?)', [chargeId, studentId, method, walletRef, c.amount_cents, new Date()]); }
    catch (e) { await conn.rollback(); if (e.code === 'ER_DUP_ENTRY') return { error: 'duplicate' }; throw e; }
    await conn.query("UPDATE charges SET status = 'pending' WHERE id = ?", [chargeId]);
    await conn.commit();
    return { ok: true, paymentId: ins.insertId };
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

// ---------- office side ----------
const PAY_SELECT =
  'SELECT p.id, p.charge_id, p.method, p.wallet_ref, p.amount_cents, p.status, p.submitted_at, p.verified_at, p.reject_reason, p.receipt_no, c.description, c.request_id, a.office_code, o.name AS office_name, ' +
  'r.reference_no, s.id AS student_id, s.given_name, s.family_name, s.student_no, s.college AS student_college ' +
  'FROM payments p JOIN charges c ON c.id = p.charge_id JOIN approvals a ON a.id = c.approval_id JOIN clearance_requests r ON r.id = c.request_id JOIN users s ON s.id = p.student_id LEFT JOIN offices o ON o.code = a.office_code ';

async function queueFor(user, view = 'awaiting') {
  const sc = scope(user); if (!sc) return [];
  let sql = PAY_SELECT + 'WHERE ' + sc.sql; const params = [...sc.params];
  if (['awaiting', 'paid', 'rejected'].includes(view)) { sql += ' AND p.status = ?'; params.push(view); }
  const [r] = await db.query(sql + ' ORDER BY (p.status = \'awaiting\') DESC, p.id DESC LIMIT 200', params);
  return r;
}
async function paymentForOffice(id, user) {
  const sc = scope(user); if (!sc) return null;
  const [r] = await db.query(PAY_SELECT + 'WHERE p.id = ? AND ' + sc.sql, [id, ...sc.params]); return r[0];
}
async function paymentById(id) { const [r] = await db.query(PAY_SELECT + 'WHERE p.id = ?', [id]); return r[0]; }

// Confirm or reject. One transaction; the payment row is locked, so two staff cannot both decide it.
async function decidePayment({ paymentId, user, confirm, reason, ip }) {
  const sc = scope(user); if (!sc) return { forbidden: true };
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[p]] = await conn.query('SELECT p.id, p.status, p.charge_id, p.student_id, p.amount_cents, c.request_id FROM payments p JOIN charges c ON c.id = p.charge_id JOIN approvals a ON a.id = c.approval_id JOIN users s ON s.id = p.student_id WHERE p.id = ? AND ' + sc.sql + ' FOR UPDATE', [paymentId, ...sc.params]);
    if (!p) { await conn.rollback(); return { notFound: true }; }
    if (p.status !== 'awaiting') { await conn.rollback(); return { error: 'This payment was already decided.' }; }
    const now = new Date();
    let receipt = null;
    if (confirm) {
      receipt = 'OR-' + now.getFullYear() + '-' + String(p.id).padStart(6, '0');
      await conn.query("UPDATE payments SET status = 'paid', verified_by = ?, verified_at = ?, receipt_no = ? WHERE id = ?", [user.id, now, receipt, p.id]);
      await conn.query("UPDATE charges SET status = 'paid', paid_at = ? WHERE id = ?", [now, p.charge_id]);
    } else {
      await conn.query("UPDATE payments SET status = 'rejected', verified_by = ?, verified_at = ?, reject_reason = ? WHERE id = ?", [user.id, now, reason, p.id]);
      await conn.query("UPDATE charges SET status = 'unpaid' WHERE id = ?", [p.charge_id]);
    }
    await Audit.log(conn, { actor: user, action: confirm ? 'payment_confirmed' : 'payment_rejected', entity: 'payment', entityId: p.id, requestId: p.request_id, details: (confirm ? receipt : reason), ip });
    await conn.commit();
    return { ok: true, receipt, studentId: p.student_id, requestId: p.request_id };
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

// The office may waive a fee that is still unpaid (for example a scholar). Needs a reason and is audited.
async function waiveCharge({ chargeId, user, reason, ip }) {
  const sc = scope(user); if (!sc) return { forbidden: true };
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const [[c]] = await conn.query('SELECT c.id, c.status, c.request_id, c.description, c.amount_cents, r.student_id, r.reference_no FROM charges c JOIN approvals a ON a.id = c.approval_id JOIN clearance_requests r ON r.id = c.request_id JOIN users s ON s.id = r.student_id WHERE c.id = ? AND ' + sc.sql + ' FOR UPDATE', [chargeId, ...sc.params]);
    if (!c) { await conn.rollback(); return { notFound: true }; }
    if (c.status !== 'unpaid') { await conn.rollback(); return { error: c.status === 'pending' ? 'A payment is waiting for you to verify. Confirm or reject it first.' : 'This fee is already ' + c.status + '.' }; }
    await conn.query("UPDATE charges SET status = 'waived', waived_by = ?, waive_reason = ? WHERE id = ?", [user.id, reason, c.id]);
    await Audit.log(conn, { actor: user, action: 'charge_waived', entity: 'charge', entityId: c.id, requestId: c.request_id, details: c.description + ' — ' + reason, ip });
    await conn.commit();
    return { ok: true, charge: c };
  } catch (e) { await conn.rollback(); throw e; } finally { conn.release(); }
}

// ---------- admin overview ----------
async function overview() {
  const [r] = await db.query(
    "SELECT o.code, o.name AS office_name, " +
    "(SELECT COUNT(*) FROM payments p JOIN charges c ON c.id = p.charge_id JOIN approvals a ON a.id = c.approval_id WHERE a.office_code = o.code AND p.status = 'awaiting') AS awaiting, " +
    "(SELECT COALESCE(SUM(p.amount_cents), 0) FROM payments p JOIN charges c ON c.id = p.charge_id JOIN approvals a ON a.id = c.approval_id WHERE a.office_code = o.code AND p.status = 'paid') AS collected, " +
    "(SELECT COUNT(*) FROM payments p JOIN charges c ON c.id = p.charge_id JOIN approvals a ON a.id = c.approval_id WHERE a.office_code = o.code AND p.status = 'rejected') AS rejected, " +
    "(SELECT COALESCE(SUM(c.amount_cents), 0) FROM charges c JOIN approvals a ON a.id = c.approval_id JOIN clearance_requests r ON r.id = c.request_id WHERE a.office_code = o.code AND c.status IN ('unpaid','pending') AND r.status = 'in_progress') AS unpaid " +
    'FROM offices o WHERE EXISTS (SELECT 1 FROM fees f WHERE f.office_code = o.code) ORDER BY o.name');
  return r;
}
async function history(limit = 100) {
  const [r] = await db.query(PAY_SELECT + 'ORDER BY p.id DESC LIMIT ?', [limit]); return r;
}

module.exports = { scope, listFees, findFee, createFee, updateFee, activeFeesForOffices, listWallets, saveWallet, toggleWallet, walletsFor,
  chargesForRequest, chargesForApproval, chargeOwned, submitPayment, queueFor, paymentForOffice, paymentById, decidePayment, waiveCharge, overview, history };
