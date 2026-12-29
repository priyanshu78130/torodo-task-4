import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { ApiError } from './http.js';

export const DEFAULT_PAYMENT_WEBHOOK_SECRET = 'khelbaadi-local-sandbox-secret';

export function signWebhook(rawBody, secret) {
  return `sha256=${createHmac('sha256', secret).update(rawBody).digest('hex')}`;
}

function verifySignature(rawBody, signature, secret) {
  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/i.test(signature)) return false;
  const supplied = Buffer.from(signature.slice(7), 'hex');
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}

function view(row) {
  return {
    paymentNumber: row.payment_number,
    booking: row.booking,
    amountPaise: row.amount_paise,
    status: row.status,
    refundedPaise: row.refunded_paise,
    refundablePaise: row.amount_paise - row.refunded_paise,
  };
}

export function getPayment(db, paymentNumber) {
  const row = db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(paymentNumber);
  if (!row) throw new ApiError(404, 'NO_SUCH_PAYMENT', 'That payment does not exist.');
  return view(row);
}

export function startPayment(db, body, now) {
  const bookingRef = body?.bookingRef;
  if (typeof bookingRef !== 'string' || !bookingRef.trim()) throw new ApiError(400, 'INVALID_INPUT', 'bookingRef is required.');
  const booking = db.prepare('SELECT ref, amount_paise FROM bookings WHERE ref = ?').get(bookingRef.trim());
  if (!booking) throw new ApiError(404, 'NO_SUCH_BOOKING', 'That booking does not exist.');
  const paymentNumber = `PAY-${randomUUID().toUpperCase()}`;
  db.prepare(`INSERT INTO payments (booking, amount_paise, status, payment_number, created_at, updated_at)
              VALUES (?, ?, 'started', ?, ?, ?)`)
    .run(booking.ref, booking.amount_paise, paymentNumber, now, now);
  return { ...view(db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(paymentNumber)), sandboxUrl: `/sandbox.html?paymentNumber=${encodeURIComponent(paymentNumber)}` };
}

export function cancelPayment(db, paymentNumber, now) {
  const row = db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(paymentNumber);
  if (!row) throw new ApiError(404, 'NO_SUCH_PAYMENT', 'That payment does not exist.');
  if (row.status === 'cancelled') return view(row);
  if (row.status !== 'started') throw new ApiError(409, 'PAYMENT_NOT_STARTABLE', 'Only a started payment can be cancelled.');
  db.prepare("UPDATE payments SET status = 'cancelled', updated_at = ? WHERE payment_number = ? AND status = 'started'")
    .run(now, paymentNumber);
  return view(db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(paymentNumber));
}

/** The only function that changes a payment to paid; callers must be the signed /webhook route. */
export function receiveWebhook(db, rawBody, signature, secret, now) {
  if (!verifySignature(rawBody, signature, secret)) throw new ApiError(401, 'INVALID_SIGNATURE', 'The payment webhook signature is missing or invalid.');
  let payload;
  try { payload = JSON.parse(rawBody.toString('utf8')); }
  catch { throw new ApiError(400, 'INVALID_INPUT', 'The signed webhook body must be valid JSON.'); }
  if (!payload || typeof payload.payment_number !== 'string' || payload.status !== 'paid' || !Number.isSafeInteger(payload.amount_paise))
    throw new ApiError(400, 'INVALID_INPUT', 'The signed webhook payload is incomplete.');

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(payload.payment_number);
    if (!row) throw new ApiError(404, 'NO_SUCH_PAYMENT', 'That payment does not exist.');
    if (row.amount_paise !== payload.amount_paise) throw new ApiError(400, 'AMOUNT_MISMATCH', 'The webhook amount does not match the payment.');
    if (row.status === 'paid' || row.status === 'refunded') {
      db.exec('COMMIT');
      return { ...view(row), duplicate: true };
    }
    if (row.status !== 'started') throw new ApiError(409, 'PAYMENT_NOT_STARTABLE', 'A cancelled payment cannot be marked paid.');
    db.prepare("UPDATE payments SET status = 'paid', updated_at = ? WHERE payment_number = ? AND status = 'started'")
      .run(now, payload.payment_number);
    const updated = db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(payload.payment_number);
    db.exec('COMMIT');
    return { ...view(updated), duplicate: false };
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function refundPayment(db, paymentNumber, body, now) {
  const amount = body?.amountPaise;
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new ApiError(400, 'INVALID_INPUT', 'amountPaise must be a positive whole number.');
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(paymentNumber);
    if (!row) throw new ApiError(404, 'NO_SUCH_PAYMENT', 'That payment does not exist.');
    if (!['paid', 'refunded'].includes(row.status)) throw new ApiError(409, 'PAYMENT_NOT_PAID', 'Only a paid payment can be refunded.');
    const remaining = row.amount_paise - row.refunded_paise;
    if (amount > remaining) throw new ApiError(422, 'REFUND_TOO_LARGE', 'A refund cannot exceed the remaining paid amount.');
    db.prepare('INSERT INTO payment_refunds (payment_number, amount_paise, created_at) VALUES (?, ?, ?)')
      .run(paymentNumber, amount, now);
    const refunded = row.refunded_paise + amount;
    const status = refunded === row.amount_paise ? 'refunded' : 'paid';
    db.prepare('UPDATE payments SET refunded_paise = ?, status = ?, updated_at = ? WHERE payment_number = ?')
      .run(refunded, status, now, paymentNumber);
    const updated = db.prepare('SELECT * FROM payments WHERE payment_number = ?').get(paymentNumber);
    db.exec('COMMIT');
    return view(updated);
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}
