// The HTTP API. The contract (paths, bodies, status codes) is in docs/booking-rules.md section 7.
import { clock } from './clock.js';
import { ApiError, readJson, readRaw, sendJson } from './http.js';
import { confirmHold, createHold, releaseHold } from './holds.js';
import { gridFor } from './slots.js';
import { isValidDate } from './ist.js';
import { getPitch, venues } from './venues.js';
import { cancelPayment, getPayment, receiveWebhook, refundPayment, signWebhook, startPayment } from './payments.js';

export function registerRoutes(router, { server, paymentSecret }) {
  router.get('/api/health', ({ res }) => sendJson(res, 200, { ok: true }));

  router.get('/api/venues', ({ res }) => {
    sendJson(res, 200, {
      venues: venues.map((v) => ({
        id: v.id,
        name: v.name,
        area: v.area,
        opens: v.opens,
        closes: v.closes,
        lateClose: v.lateClose,
        closedDays: v.closedDays,
        pitches: v.pitches,
      })),
    });
  });

  router.get('/api/slots', async ({ res, url, db }) => {
    const pitch = getPitch(url.searchParams.get('pitch'));
    if (!pitch) throw new ApiError(404, 'NO_SUCH_PITCH', 'There is no pitch with that id.');
    const date = url.searchParams.get('date') ?? '';
    if (!isValidDate(date)) throw new ApiError(400, 'INVALID_INPUT', 'date must be a real date written as YYYY-MM-DD.');
    const slots = await gridFor(db, pitch, date, clock.now());
    sendJson(res, 200, { pitch: pitch.id, date, slots });
  });

  router.post('/api/holds', async ({ req, res, db }) => {
    const body = await readJson(req);
    const hold = await createHold(db, body, clock.now());
    sendJson(res, 201, hold);
  });

  router.post('/api/holds/:id/confirm', async ({ res, params, db }) => {
    const booking = await confirmHold(db, params.id, clock.now());
    sendJson(res, 200, booking);
  });

  router.delete('/api/holds/:id', async ({ res, params, db }) => {
    await releaseHold(db, params.id, clock.now());
    sendJson(res, 204);
  });

  router.post('/api/payments', async ({ req, res, db }) => {
    const body = await readJson(req);
    sendJson(res, 201, startPayment(db, body, clock.now()));
  });

  router.get('/api/payments/:paymentNumber', ({ res, params, db }) => {
    sendJson(res, 200, getPayment(db, params.paymentNumber));
  });

  router.post('/api/payments/:paymentNumber/cancel', ({ res, params, db }) => {
    sendJson(res, 200, cancelPayment(db, params.paymentNumber, clock.now()));
  });

  router.post('/api/payments/:paymentNumber/refunds', async ({ req, res, params, db }) => {
    const body = await readJson(req);
    sendJson(res, 201, refundPayment(db, params.paymentNumber, body, clock.now()));
  });

  // Local pretend Payment Service. Pay now sends a real HTTP request to /webhook,
  // signed with the same sandbox secret configured in the app.
  router.post('/api/sandbox/payments/:paymentNumber/pay', async ({ res, params, db }) => {
    const payment = getPayment(db, params.paymentNumber);
    if (payment.status === 'paid' || payment.status === 'refunded') {
      sendJson(res, 200, { ...payment, duplicate: true });
      return;
    }
    if (payment.status !== 'started') throw new ApiError(409, 'PAYMENT_NOT_STARTABLE', 'Only a started payment can be paid.');
    const rawBody = Buffer.from(JSON.stringify({
      payment_number: payment.paymentNumber,
      amount_paise: payment.amountPaise,
      status: 'paid',
    }));
    const address = server.address();
    if (!address || typeof address === 'string') throw new ApiError(503, 'SANDBOX_UNAVAILABLE', 'The local payment service is not listening.');
    const response = await fetch(`http://127.0.0.1:${address.port}/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-payment-signature': signWebhook(rawBody, paymentSecret) },
      body: rawBody,
    });
    const text = await response.text();
    sendJson(res, response.status, text ? JSON.parse(text) : null);
  });

  router.post('/api/sandbox/payments/:paymentNumber/cancel', async ({ res, params }) => {
    const address = server.address();
    if (!address || typeof address === 'string') throw new ApiError(503, 'SANDBOX_UNAVAILABLE', 'The local payment service is not listening.');
    const response = await fetch(`http://127.0.0.1:${address.port}/api/payments/${encodeURIComponent(params.paymentNumber)}/cancel`, { method: 'POST' });
    const text = await response.text();
    sendJson(res, response.status, text ? JSON.parse(text) : null);
  });

  router.post('/webhook', async ({ req, res, db }) => {
    const rawBody = await readRaw(req);
    const payment = receiveWebhook(db, rawBody, req.headers['x-payment-signature'], paymentSecret, clock.now());
    sendJson(res, 200, payment);
  });
}
