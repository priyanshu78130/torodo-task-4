import { formatRupees } from './format.js';

const form = document.getElementById('refund-form');
const paymentNumber = document.getElementById('payment-number');
const amount = document.getElementById('amount');
const status = document.getElementById('status');
const error = document.getElementById('error');

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  status.textContent = '';
  error.textContent = '';
  const amountPaise = Math.round(Number(amount.value) * 100);
  try {
    const response = await fetch(`/api/payments/${encodeURIComponent(paymentNumber.value.trim())}/refunds`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ amountPaise }),
    });
    const text = await response.text();
    const payment = text ? JSON.parse(text) : null;
    if (!response.ok) throw new Error(payment?.error?.message || `Request failed (${response.status})`);
    status.textContent = `Refund recorded. Total refunded ${formatRupees(payment.refundedPaise)}; remaining refundable ${formatRupees(payment.refundablePaise)}.`;
  } catch (err) { error.textContent = err.message; }
});
