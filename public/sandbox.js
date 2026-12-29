import { formatRupees } from './format.js';

const params = new URLSearchParams(location.search);
const paymentNumber = params.get('paymentNumber');
const summary = document.getElementById('summary');
const status = document.getElementById('status');
const error = document.getElementById('error');
const pay = document.getElementById('pay-now');
const cancel = document.getElementById('cancel');

async function api(method, path) {
  const response = await fetch(path, { method });
  const text = await response.text();
  const body = text ? JSON.parse(text) : null;
  if (!response.ok) throw new Error(body?.error?.message || `Request failed (${response.status})`);
  return body;
}

if (!paymentNumber) {
  summary.textContent = 'No payment number was provided.';
  pay.disabled = true;
  cancel.disabled = true;
} else {
  try {
    const payment = await api('GET', `/api/payments/${encodeURIComponent(paymentNumber)}`);
    summary.textContent = `Payment ${payment.paymentNumber} · booking ${payment.booking}: ${formatRupees(payment.amountPaise)} · status ${payment.status}`;
    if (payment.status !== 'started') { pay.disabled = true; cancel.disabled = true; }
  } catch (err) { error.textContent = err.message; pay.disabled = true; cancel.disabled = true; }
}

pay.addEventListener('click', async () => {
  pay.disabled = true;
  cancel.disabled = true;
  error.textContent = '';
  status.textContent = 'Sending a signed webhook from the local pretend payment service…';
  try {
    const payment = await api('POST', `/api/sandbox/payments/${encodeURIComponent(paymentNumber)}/pay`);
    summary.textContent = `Payment ${payment.paymentNumber} · booking ${payment.booking}: ${formatRupees(payment.amountPaise)} · status ${payment.status}`;
    status.textContent = 'Payment confirmed by the signed webhook.';
  } catch (err) {
    error.textContent = err.message;
    status.textContent = '';
    pay.disabled = false;
    cancel.disabled = false;
  }
});

cancel.addEventListener('click', async () => {
  pay.disabled = true;
  cancel.disabled = true;
  error.textContent = '';
  try {
    const payment = await api('POST', `/api/sandbox/payments/${encodeURIComponent(paymentNumber)}/cancel`);
    summary.textContent = `Payment ${payment.paymentNumber} · booking ${payment.booking}: ${formatRupees(payment.amountPaise)} · status ${payment.status}`;
    status.textContent = 'Payment cancelled. No payment was made.';
  } catch (err) {
    error.textContent = err.message;
    pay.disabled = false;
    cancel.disabled = false;
  }
});
