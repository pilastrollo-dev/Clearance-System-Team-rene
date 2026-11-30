// "What should the student do next?" in one plain sentence (pure; used by the dashboard and the clearance page).
const { pesos } = require('./money');

function nextStep({ request, rows = [], charges = [], issues = [] }) {
  if (request.status === 'completed') {
    return { tone: 'ok', title: 'Your clearance is complete', text: 'Every signature is done. Open the printable clearance (save it as PDF) and show the QR code when it is asked for.', action: { label: 'Open printable clearance', href: '/forms/' + request.id } };
  }
  if (request.status === 'cancelled') {
    return { tone: 'info', title: 'This clearance was cancelled', text: 'You can start a new one any time.', action: { label: 'Start a new clearance', href: '/student/clearances/new' } };
  }
  const open = issues.filter((i) => i.status === 'open');
  if (open.length) {
    const a = rows.find((r) => r.id === open[0].approval_id);
    return { tone: 'bad', title: (a ? a.label : 'An office') + ' put your clearance On Hold', text: open[0].description + ' Settle it with that office, then ask them to review it.', action: null };
  }
  const unpaid = charges.filter((c) => c.status === 'unpaid');
  if (unpaid.length) {
    const c = unpaid[0], total = unpaid.reduce((n, x) => n + Number(x.amount_cents), 0);
    return { tone: 'warn', title: 'Pay ' + pesos(c.amount_cents) + ' to ' + c.office_name,
      text: unpaid.length > 1 ? 'You have ' + unpaid.length + ' fees (' + pesos(total) + ' in all). Pay each by GCash or Maya; the office clears you after it verifies the payment.' : 'Pay by GCash or Maya, then type the reference number. The office clears you after it verifies it.',
      action: { label: 'Pay now', href: '/student/charges/' + c.id + '/pay' } };
  }
  const pending = charges.filter((c) => c.status === 'pending');
  if (pending.length) return { tone: 'info', title: 'Waiting for ' + pending[0].office_name + ' to verify your payment', text: 'You do not need to do anything. You will be notified when it is confirmed.', action: null };
  const waiting = rows.filter((r) => r.status !== 'cleared');
  if (!waiting.length) return { tone: 'info', title: 'Almost there', text: 'All signatures are in. Your clearance is being finalised.', action: null };
  const names = waiting.slice(0, 3).map((r) => r.label).join(', ') + (waiting.length > 3 ? ' and ' + (waiting.length - 3) + ' more' : '');
  return { tone: 'info', title: 'Waiting for ' + waiting.length + ' signature' + (waiting.length === 1 ? '' : 's'), text: names + '. You do not need to do anything; everyone was notified and you will hear from us.', action: null };
}

module.exports = { nextStep };
