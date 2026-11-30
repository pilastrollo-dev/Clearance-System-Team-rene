// Money is always integer centavos. Never floats.
const pesos = (cents) => '₱' + (Number(cents) / 100).toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

// "150", "150.5", "1,250.00" -> centavos. Rejects zero, negatives, more than 2 decimals, > ₱1,000,000.
function parsePesos(input) {
  const t = String(input == null ? '' : input).trim().replace(/[,\s₱]/g, '');
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(t);
  if (!m) return { ok: false, error: 'Enter an amount like 150 or 150.50.' };
  const cents = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0') || 0);
  if (cents <= 0) return { ok: false, error: 'The amount must be more than zero.' };
  if (cents > 100000000) return { ok: false, error: 'The amount is too large.' };
  return { ok: true, cents };
}
const toPesosInput = (cents) => (Number(cents) / 100).toFixed(2);

module.exports = { pesos, parsePesos, toPesosInput };
