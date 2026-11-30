// Admin: fees, office e-wallet details and the payments overview.
const { Router } = require('express');
const Payments = require('../models/payments');
const Purposes = require('../models/purposes');
const Audit = require('../models/audit');
const { parsePesos, toPesosInput } = require('../lib/money');
const { validateSignatureDataUrl } = require('../lib/signature');

const router = Router();
const str = (v, n = 120) => String(v || '').trim().slice(0, n);
const audit = (req, action, entity, details) => Audit.write({ actor: req.session.user, action, entity, details, ip: req.ip });

async function page(res, status, form = '', errors = {}, old = {}) {
  const [fees, wallets, offices] = await Promise.all([Payments.listFees(), Payments.listWallets(), Purposes.offices()]);
  res.status(status).render('admin/fees', { title: 'Fees and wallets', fees: fees.map((f) => ({ ...f, amount: toPesosInput(f.amount_cents) })), wallets, offices: offices.filter((o) => o.is_active), form, errors, old });
}
router.get('/fees', (req, res, next) => page(res, 200).catch(next));

function readFee(b, offices) {
  const o = { office_code: str(b.office_code, 10), name: str(b.name, 100), amount: str(b.amount, 14) }, e = {};
  if (b.office_code !== undefined && !offices.some((x) => x.code === o.office_code)) e.office_code = 'Choose the office.';
  if (o.name.length < 3) e.name = 'Enter what the fee is for (at least 3 characters).';
  const m = parsePesos(o.amount); if (!m.ok) e.amount = m.error; else o.cents = m.cents;
  return { o, e };
}
router.post('/fees', async (req, res, next) => {
  try {
    const { o, e } = readFee(req.body, await Purposes.offices());
    if (Object.keys(e).length) return page(res, 422, 'new-fee', e, o);
    await Payments.createFee({ office_code: o.office_code, name: o.name, amount_cents: o.cents });
    await audit(req, 'fee_created', 'fee', o.office_code + ' ' + o.name + ' ' + o.amount);
    req.session.flash = 'Fee added. It applies to clearances submitted from now on.'; res.redirect(303, '/admin/fees');
  } catch (x) { next(x); }
});
router.post('/fees/:id', async (req, res, next) => {
  try {
    const id = Number(req.params.id) || 0;
    if (!(await Payments.findFee(id))) return res.status(404).render('error', { title: 'Not found', heading: 'Not found', message: 'That fee does not exist.' });
    const { o, e } = readFee({ ...req.body, office_code: undefined }, []);
    if (Object.keys(e).length) return page(res, 422, 'fee-' + id, e, o);
    await Payments.updateFee(id, { name: o.name, amount_cents: o.cents, is_active: req.body.is_active === '1' });
    await audit(req, 'fee_updated', 'fee', id + ' ' + o.name + ' ' + o.amount + (req.body.is_active === '1' ? '' : ' (off)'));
    req.session.flash = 'Fee saved. Existing clearances keep the amount they were created with.'; res.redirect(303, '/admin/fees');
  } catch (x) { next(x); }
});
router.post('/wallets', async (req, res, next) => {
  try {
    const offices = await Purposes.offices();
    const o = { office_code: str(req.body.office_code, 10), method: str(req.body.method, 6), account_name: str(req.body.account_name, 100), account_number: str(req.body.account_number, 30), instructions: str(req.body.instructions, 255) }, e = {};
    if (!offices.some((x) => x.code === o.office_code)) e.office_code = 'Choose the office.';
    if (!['gcash', 'maya'].includes(o.method)) e.method = 'Choose GCash or Maya.';
    if (o.account_name.length < 3) e.account_name = 'Enter the name on the e-wallet account.';
    if (!/^[0-9 +\-]{7,30}$/.test(o.account_number)) e.account_number = 'Enter the mobile number of the e-wallet (digits, spaces, + or -).';
    const img = str(req.body.qr_image, 400000);
    if (img) { const v = validateSignatureDataUrl(img); if (!v.ok) e.qr_image = v.error; }
    if (Object.keys(e).length) return page(res, 422, 'wallet', e, o);
    await Payments.saveWallet({ ...o, qr_image: img || null });
    await audit(req, 'wallet_saved', 'wallet', o.office_code + ' ' + o.method + ' ' + o.account_number);
    req.session.flash = 'E-wallet details saved. Students will see them when paying this office.'; res.redirect(303, '/admin/fees');
  } catch (x) { next(x); }
});
router.post('/wallets/:id/toggle', async (req, res, next) => {
  try { await Payments.toggleWallet(Number(req.params.id) || 0); await audit(req, 'wallet_toggled', 'wallet', String(req.params.id)); res.redirect(303, '/admin/fees'); } catch (x) { next(x); }
});
router.get('/payments', async (req, res, next) => {
  try {
    const [overview, history] = await Promise.all([Payments.overview(), Payments.history(100)]);
    res.render('admin/payments', { title: 'Payments', overview, awaiting: overview.reduce((n, o) => n + Number(o.awaiting), 0), history });
  } catch (e) { next(e); }
});
module.exports = router;
