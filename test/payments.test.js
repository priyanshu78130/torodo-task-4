import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { startServer } from './helpers/server.js';
import { DEFAULT_PAYMENT_WEBHOOK_SECRET, signWebhook } from '../src/payments.js';

let app;
beforeEach(async () => { app = await startServer('2026-12-17T10:00:00+05:30'); });
afterEach(async () => { await app.close(); });

async function startedPayment() {
  const hold = await app.post('/api/holds', {
    slotId: 'VN-C1-2026-12-17-18', name: 'Payment test', phone: '9000012345',
  });
  assert.equal(hold.status, 201);
  const booking = await app.post(`/api/holds/${hold.body.holdId}/confirm`);
  assert.equal(booking.status, 200);
  const payment = await app.post('/api/payments', { bookingRef: booking.body.bookingRef });
  assert.equal(payment.status, 201);
  assert.equal(payment.body.status, 'started');
  return payment.body;
}

function row(paymentNumber) {
  return app.db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(paymentNumber);
}

async function sendWebhook(rawBody, signature) {
  const response = await fetch(`${app.base}/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(signature ? { 'x-payment-signature': signature } : {}) },
    body: rawBody,
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
}

test('Paid: a valid signed webhook marks the payment paid', async () => {
  const payment = await startedPayment();
  const result = await app.post(`/api/sandbox/payments/${payment.paymentNumber}/pay`);
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'paid');
  assert.equal(row(payment.paymentNumber).status, 'paid');
});

test('Cancelled: cancel leaves the payment not paid', async () => {
  const payment = await startedPayment();
  const result = await app.post(`/api/sandbox/payments/${payment.paymentNumber}/cancel`);
  assert.equal(result.status, 200);
  assert.equal(result.body.status, 'cancelled');
  assert.notEqual(row(payment.paymentNumber).status, 'paid');
  const payNow = await app.post(`/api/sandbox/payments/${payment.paymentNumber}/pay`);
  assert.equal(payNow.status, 409);
  assert.equal(row(payment.paymentNumber).status, 'cancelled');
});

test('Wrong signature: returns 401 and changes nothing', async () => {
  const payment = await startedPayment();
  const before = row(payment.paymentNumber);
  const raw = JSON.stringify({ payment_number: payment.paymentNumber, amount_paise: payment.amountPaise, status: 'paid' });
  const result = await sendWebhook(raw, `sha256=${'0'.repeat(64)}`);
  assert.equal(result.status, 401);
  assert.deepEqual(row(payment.paymentNumber), before);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 1);
});

test('Message twice: duplicate webhook is a no-op and creates no duplicate payment or booking', async () => {
  const payment = await startedPayment();
  const raw = JSON.stringify({ payment_number: payment.paymentNumber, amount_paise: payment.amountPaise, status: 'paid' });
  const signature = signWebhook(raw, DEFAULT_PAYMENT_WEBHOOK_SECRET);
  const first = await sendWebhook(raw, signature);
  assert.equal(first.status, 200);
  assert.equal(first.body.duplicate, false);
  const afterFirst = row(payment.paymentNumber);
  const second = await sendWebhook(raw, signature);
  assert.equal(second.status, 200);
  assert.equal(second.body.duplicate, true);
  assert.deepEqual(row(payment.paymentNumber), afterFirst);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM payments').get().n, 1);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM bookings').get().n, 1);
  assert.throws(() => app.db.prepare(`INSERT INTO payments (booking, amount_paise, status, payment_number, created_at, updated_at)
    VALUES (?, ?, 'started', ?, 0, 0)`).run(payment.booking, payment.amountPaise, payment.paymentNumber));
});

test('Refund too large: rejected and records nothing', async () => {
  const payment = await startedPayment();
  assert.equal((await app.post(`/api/sandbox/payments/${payment.paymentNumber}/pay`)).status, 200);
  const before = row(payment.paymentNumber);
  const result = await app.post(`/api/payments/${payment.paymentNumber}/refunds`, { amountPaise: payment.amountPaise + 1 });
  assert.equal(result.status, 422);
  assert.equal(result.body.error.code, 'REFUND_TOO_LARGE');
  assert.deepEqual(row(payment.paymentNumber), before);
  assert.equal(app.db.prepare('SELECT COUNT(*) AS n FROM payment_refunds').get().n, 0);
});
