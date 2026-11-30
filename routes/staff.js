
// Signers: instructors and office staff (including Registrar and Dean).
const { Router } = require('express');
const R = require('../lib/rules');
const Academics = require('../models/academics');
const Clearances = require('../models/clearances');
const Users = require('../models/users');
const Payments = require('../models/payments');
const PayService = require('../services/payment-service');
const Service = require('../services/clearanceService');
const Letters = require('../models/letters');
const Audit = require('../models/audit');
const { sendPdf } = require('../lib/pdf-send');

const router = Router();
const VIEWS = ['action', 'waiting', 'on_hold', 'overdue', 'history', 'all'];
const nf = (res) => res.status(404).render('error', {
  title: 'Not found',
  heading: 'Not found',
  message: 'That request does not exist or is not assigned to you.'
});
const num = (v) => Number(v) || 0;

router.get('/', async (req, res, next) => {
  try {
    const u = req.session.user;
    const f = {
      view: VIEWS.includes(req.query.view) ? req.query.view : 'action',
      q: String(req.query.q || '').trim().slice(0, 60),
      subject_id: num(req.query.subject_id),
      section_id: num(req.query.section_id)
    };
    const term = await Academics.currentTerm();
    const now = new Date();
    const rows = (await Clearances.queueFor(u, f, now))
      .map((a) => ({ ...a, overdue: R.isOverdue(a, now) }));
    const assignments = u.role === 'instructor' && term
      ? await Academics.assignmentsOf(u.id, term.id) : [];
    const subjects = [...new Map(assignments.map((a) =>
      [a.subject_id, { id: a.subject_id, label: a.subject_code }]
    )).values()];
    const sections = u.role === 'instructor'
      ? [...new Map(assignments.map((a) =>
          [a.section_id, { id: a.section_id, label: a.section_label }]
        )).values()]
      : (await Academics.sections()).map((s) => ({ id: s.id, label: s.label }));

    res.render('staff/inbox', {
      title: 'Clearance requests', rows, f, assignments, subjects, sections,
      isDept: u.office_code === 'DEPT'
    });
  } catch (e) { next(e); }
});

router.get('/students', async (req, res, next) => {
  try {
    const u = req.session.user;
    if (u.role !== 'instructor') return res.redirect('/staff');

    const term = await Academics.currentTerm();
    const f = {
      q: String(req.query.q || '').trim().slice(0, 60),
      subject_id: num(req.query.subject_id),
      section_id: num(req.query.section_id)
    };
    const assignments = term ? await Academics.assignmentsOf(u.id, term.id) : [];
    const students = term ? await Academics.studentsOfInstructor(u.id, term.id, f) : [];

    res.render('staff/students', {
      title: 'My students', students, f, assignments,
      subjects: [...new Map(assignments.map((a) =>
        [a.subject_id, { id: a.subject_id, label: a.subject_code }]
      )).values()],
      sections: [...new Map(assignments.map((a) =>
        [a.section_id, { id: a.section_id, label: a.section_label }]
      )).values()]
    });
  } catch (e) { next(e); }
});

async function renderDetail(res, user, id, status, errors, old) {
  const a = await Clearances.approvalScoped(id, user);
  if (!a) return nf(res);

  const [all, issues] = await Promise.all([
    Clearances.approvalsFor(a.request_id),
    Clearances.issuesFor(a.request_id)
  ]);
  const [letter, letterReviews] = await Promise.all([
    Letters.metaOf(a.request_id),
    Letters.reviewsFor(a.request_id)
  ]);

  res.status(status).render('staff/detail', {
    letter,
    letterReviews,
    letterReviewed: letterReviews.some((x) => x.approval_id === a.id),
    title: a.reference_no,
    a, all, issues, errors, old,
    overdue: R.isOverdue(a),
    blocked: a.status !== 'cleared' ? R.blockedReason(a, all, issues) : null,
    readOnly: user.office_code === 'DEPT' || a.request_status !== 'in_progress',
    laterSigned: all.some((x) => x.stage > a.stage && x.status === 'cleared'),
    hasSignature: !!(await Users.signatureOf(user.id)),
    charges: await Payments.chargesForApproval(a.id),
    payReason: a.status !== 'cleared' ? R.paymentReason(a) : null,
    canWaive: PayService.canVerify(user) &&
      a.request_status === 'in_progress' && a.status !== 'cleared'
  });
}

router.get('/approvals/:id', (req, res, next) =>
  renderDetail(
    res, req.session.user, num(req.params.id), 200, {},
    { action: '', remarks: '', kind: 'general' }
  ).catch(next)
);

router.post('/approvals/:id', async (req, res, next) => {
  try {
    const id = num(req.params.id);
    const action = ['clear', 'hold', 'pending'].includes(req.body.action)
      ? req.body.action : '';
    const remarks = String(req.body.remarks || '').trim().slice(0, 255);
    const kind = String(req.body.kind || 'general');
    const old = { action, remarks, kind };

    if (!action) {
      return renderDetail(res, req.session.user, id, 422,
        { action: 'Choose what you want to do.' }, old);
    }

    const out = await Service.decide({
      approvalId: id,
      user: req.session.user,
      action, remarks, kind,
      password: String(req.body.password || ''),
      confirm: req.body.confirm,
      ip: req.ip
    });

    if (out.notFound) return nf(res);

    if (!out.ok) {
      const field = action === 'hold' ? 'remarks'
        : action === 'clear' ? 'password' : 'action';
      return renderDetail(res, req.session.user, id, 422,
        { [field]: out.errors[0] }, old);
    }

    req.session.flash = out.message;
    res.redirect(303, '/staff');
  } catch (e) { next(e); }
});

// Excuse letter: view it, then mark it as read and approved.
router.get('/approvals/:id/letter', async (req, res, next) => {
  try {
    const a = await Clearances.approvalScoped(num(req.params.id), req.session.user);
    const f = a && await Letters.fileOf(a.request_id);
    if (!f) return nf(res);

    Audit.write({
      actor: req.session.user,
      action: 'letter_viewed',
      entity: 'request',
      entityId: a.request_id,
      requestId: a.request_id,
      ip: req.ip
    }).catch(() => {});

    sendPdf(res, f);
  } catch (e) { next(e); }
});

router.post('/approvals/:id/letter-review', async (req, res, next) => {
  try {
    const u = req.session.user;
    const id = num(req.params.id);
    const a = await Clearances.approvalScoped(id, u);

    if (!a) return nf(res);

    if (u.office_code === 'DEPT' ||
        a.request_status !== 'in_progress' ||
        !(await Letters.metaOf(a.request_id))) {
      req.session.flash = 'There is no excuse letter to mark for this request.';
      return res.redirect(303, '/staff/approvals/' + id);
    }

    await Letters.markReviewed({
      approvalId: id,
      requestId: a.request_id,
      user: u
    });

    await Audit.write({
      actor: u,
      action: 'letter_read_approved',
      entity: 'approval',
      entityId: id,
      requestId: a.request_id,
      details: a.label,
      ip: req.ip
    });

    req.session.flash = 'Marked as read and approved. You can now clear and sign.';
    res.redirect(303, '/staff/approvals/' + id);
  } catch (e) { next(e); }
});

// Payments to verify.
const PAY_VIEWS = ['awaiting', 'paid', 'rejected', 'all'];

router.get('/payments', async (req, res, next) => {
  try {
    if (!PayService.canVerify(req.session.user)) return res.redirect('/staff');

    const view = PAY_VIEWS.includes(req.query.view)
      ? req.query.view : 'awaiting';

    res.render('staff/payments', {
      title: 'Payments',
      rows: await Payments.queueFor(req.session.user, view),
      view
    });
  } catch (e) { next(e); }
});

async function payDetail(res, user, id, status, errors, old) {
  const p = await Payments.paymentForOffice(id, user);

  if (!p) {
    return res.status(404).render('error', {
      title: 'Not found',
      heading: 'Not found',
      message: 'That payment does not exist or is not for your office.'
    });
  }

  res.status(status).render('staff/payment', {
    title: 'Payment ' + p.reference_no,
    p,
    wallets: await Payments.walletsFor(p.office_code),
    errors,
    old
  });
}

router.get('/payments/:id', (req, res, next) =>
  payDetail(
    res, req.session.user, Number(req.params.id) || 0,
    200, {}, { reason: '' }
  ).catch(next)
);

router.post('/payments/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id) || 0;
    const confirm = req.body.decision === 'confirm';
    const reason = String(req.body.reason || '').trim().slice(0, 255);

    if (!['confirm', 'reject'].includes(req.body.decision)) {
      return payDetail(res, req.session.user, id, 422,
        { _form: 'Choose Confirm or Reject.' }, { reason });
    }

    const out = await PayService.decide({
      user: req.session.user,
      paymentId: id,
      confirm,
      reason,
      ip: req.ip
    });

    if (out.forbidden || out.notFound) {
      return res.status(404).render('error', {
        title: 'Not found',
        heading: 'Not found',
        message: 'That payment does not exist or is not for your office.'
      });
    }

    if (!out.ok) {
      return payDetail(res, req.session.user, id, 422,
        out.errors, { reason });
    }

    req.session.flash = out.message;
    res.redirect(303, '/staff/payments');
  } catch (e) { next(e); }
});

router.post('/charges/:id/waive', async (req, res, next) => {
  try {
    const out = await PayService.waive({
      user: req.session.user,
      chargeId: Number(req.params.id) || 0,
      reason: String(req.body.waive_reason || ''),
      ip: req.ip
    });
    const back = Number(req.body.approval_id) || 0;

    if (out.forbidden || out.notFound) return nf(res);

    if (!out.ok) {
      return renderDetail(res, req.session.user, back, 422,
        out.errors, { action: '', remarks: '', kind: 'general' });
    }

    req.session.flash = out.message;
    res.redirect(303, '/staff/approvals/' + back);
  } catch (e) { next(e); }
});

module.exports = router;
