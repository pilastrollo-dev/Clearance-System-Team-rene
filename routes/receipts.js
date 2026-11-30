// Payment receipt: the student who paid, the office that verified it, or an admin.
const { Router } = require('express');
const Payments = require('../models/payments');

const router = Router();
router.get('/:id', async (req, res, next) => {
  try {
    const u = req.session.user; if (!u) return res.redirect('/login');
    const id = Number(req.params.id) || 0;
    const p = await Payments.paymentById(id);
    const allowed = p && p.status === 'paid' && (u.role === 'admin' || (u.role === 'student' && p.student_id === u.id) || !!(await Payments.paymentForOffice(id, u)));
    if (!allowed) return res.status(404).render('error', { title: 'Not found', heading: 'Not found', message: 'That receipt does not exist or you cannot open it.' });
    res.render('receipt', { title: 'Receipt ' + p.receipt_no, p });
  } catch (e) { next(e); }
});
module.exports = router;
