// Excuse letters (PDF) attached to a clearance request, and the "read and approved" mark each signer puts on them.
const { db } = require('../db');

async function metaOf(requestId, exec = db) {
  const [r] = await exec.query('SELECT id, request_id, file_name, size_bytes, uploaded_at FROM request_letters WHERE request_id = ?', [requestId]);
  return r[0] || null;
}
async function fileOf(requestId) {
  const [r] = await db.query('SELECT file_name, size_bytes, data FROM request_letters WHERE request_id = ?', [requestId]);
  return r[0] || null;
}
// reviews: one row per signer who pressed "Read and approved"
async function reviewsFor(requestId, exec = db) {
  const [r] = await exec.query(
    'SELECT lr.approval_id, lr.reviewed_at, lr.reviewer_name, a.office_code, a.subject_label, o.name AS office_name FROM letter_reviews lr ' +
    'JOIN approvals a ON a.id = lr.approval_id LEFT JOIN offices o ON o.code = a.office_code WHERE lr.request_id = ? ORDER BY lr.reviewed_at', [requestId]);
  return r.map((x) => ({ ...x, label: x.office_code === 'INSTRUCTOR' ? 'Instructor' + (x.subject_label ? ' (' + x.subject_label + ')' : '') : (x.office_name || x.office_code) }));
}
async function isReviewed(approvalId, exec = db) {
  const [r] = await exec.query('SELECT 1 FROM letter_reviews WHERE approval_id = ?', [approvalId]);
  return r.length > 0;
}
async function markReviewed({ approvalId, requestId, user }) {
  await db.query('INSERT IGNORE INTO letter_reviews (approval_id, request_id, reviewer_id, reviewer_name) VALUES (?,?,?,?)',
    [approvalId, requestId, user.id, (user.given_name + ' ' + user.family_name).slice(0, 120)]);
}

module.exports = { metaOf, fileOf, reviewsFor, isReviewed, markReviewed };
