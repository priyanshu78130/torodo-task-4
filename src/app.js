// Builds the HTTP server and opens the database. Used by server.js, the tests
// and tools/replay.js. Keep the name and the return shape: { server, db }.
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { openDb } from './db.js';
import { ApiError, Router, sendJson, serveStatic } from './http.js';
import { registerRoutes } from './routes.js';
import { DEFAULT_PAYMENT_WEBHOOK_SECRET } from './payments.js';

const PUBLIC_DIR = fileURLToPath(new URL('../public/', import.meta.url));

export function createApp({ dbPath = ':memory:', paymentSecret = process.env.PAYMENT_WEBHOOK_SECRET || DEFAULT_PAYMENT_WEBHOOK_SECRET } = {}) {
  const db = openDb(dbPath);
  const router = new Router();

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    try {
      const found = router.match(req.method, url.pathname);
      if (found.handler) {
        await found.handler({ req, res, url, params: found.params, db });
        return;
      }
      if (url.pathname.startsWith('/api/')) {
        if (found.allowed.length) throw new ApiError(405, 'METHOD_NOT_ALLOWED', 'Method not allowed.');
        throw new ApiError(404, 'NOT_FOUND', 'No such API route.');
      }
      if (req.method === 'GET' || req.method === 'HEAD') {
        await serveStatic(PUBLIC_DIR, url.pathname, res);
        return;
      }
      throw new ApiError(404, 'NOT_FOUND', 'Not found.');
    } catch (err) {
      if (err instanceof ApiError) {
        sendJson(res, err.status, { error: { code: err.code, message: err.message } });
        return;
      }
      console.error(err);
      if (!res.headersSent) {
        sendJson(res, 500, { error: { code: 'INTERNAL', message: 'Something went wrong on our side.' } });
      }
    }
  });

  registerRoutes(router, { server, paymentSecret });

  return { server, db };
}
