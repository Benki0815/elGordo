import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from './config.js';
import { LotteryPoller } from './poller.js';
import { SourceClient } from './sources.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PUBLIC_DIR = path.join(__dirname, 'public');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

async function readJsonBody(req) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > 64 * 1024) {
      throw new Error('Request-Body zu gross');
    }
    chunks.push(chunk);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function serveStatic(reqPath, res) {
  const cleanPath = reqPath === '/' ? '/index.html' : reqPath;
  const resolved = path.resolve(PUBLIC_DIR, `.${cleanPath}`);
  if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const ext = path.extname(resolved);
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
  });
  fs.createReadStream(resolved).pipe(res);
}

export function createApp({
  dataDir = process.env.DATA_DIR || path.resolve(process.cwd(), 'data'),
  sourceClient = new SourceClient(),
  nowFn = () => new Date(),
  autoStartPoller = true,
} = {}) {
  const store = new Store(dataDir);
  const poller = new LotteryPoller({ store, sourceClient, nowFn });
  const sseClients = new Set();

  const broadcast = (snapshot) => {
    const payload = `event: state\ndata: ${JSON.stringify(snapshot)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  poller.on('state', broadcast);

  // Heartbeat keeps SSE connections alive through reverse proxies
  const heartbeat = setInterval(() => {
    for (const client of sseClients) {
      try {
        client.write(': heartbeat\n\n');
      } catch {
        sseClients.delete(client);
      }
    }
  }, 25_000);

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;

      if (req.method === 'GET' && pathname === '/api/health') {
        return sendJson(res, 200, { ok: true, uptimeSeconds: Math.round(process.uptime()) });
      }

      if (req.method === 'GET' && pathname === '/api/state') {
        return sendJson(res, 200, poller.getSnapshot());
      }

      if (req.method === 'GET' && pathname === '/api/events') {
        res.writeHead(200, {
          'Content-Type': 'text/event-stream; charset=utf-8',
          'Cache-Control': 'no-cache, no-transform',
          Connection: 'keep-alive',
          'X-Accel-Buffering': 'no',
        });
        res.write(`event: state\ndata: ${JSON.stringify(poller.getSnapshot())}\n\n`);
        sseClients.add(res);
        req.on('close', () => {
          sseClients.delete(res);
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/api/config') {
        const body = await readJsonBody(req);
        try {
          poller.updateConfig(body);
          return sendJson(res, 200, poller.getSnapshot());
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === 'POST' && pathname === '/api/poll') {
        const body = await readJsonBody(req);
        const snapshot = await poller.pollNow({
          trigger: 'manual',
          forceCrossCheck: Boolean(body?.crossCheck),
        });
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'POST' && pathname === '/api/simulate') {
        const body = await readJsonBody(req);
        try {
          const type =
            body?.type === 'tier' || body?.type === 'test_win' || body?.type === '2025'
              ? body.type
              : '2025';
          const snapshot = await poller.startSimulation(type, {
            tier: body?.tier,
            ticket: body?.ticket,
          });
          return sendJson(res, 200, snapshot);
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === 'POST' && pathname === '/api/simulate/stop') {
        const snapshot = await poller.stopSimulation();
        return sendJson(res, 200, snapshot);
      }

      if (req.method === 'GET') {
        return serveStatic(pathname, res);
      }

      res.writeHead(405, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    } catch (err) {
      sendJson(res, 500, { error: err.message || 'Interner Serverfehler' });
    }
  });

  if (autoStartPoller) {
    poller.start();
  }

  const close = () =>
    new Promise((resolve) => {
      clearInterval(heartbeat);
      poller.stop();
      for (const client of sseClients) {
        try {
          client.end();
        } catch {
          // ignore
        }
      }
      sseClients.clear();
      server.close(() => resolve());
    });

  return { server, poller, store, close };
}

// Start HTTP server when invoked directly as entrypoint
const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isMain) {
  const port = Number.parseInt(process.env.PORT || '8080', 10);
  const host = process.env.HOST || '0.0.0.0';
  const app = createApp();
  app.server.listen(port, host, () => {
    console.log(`El Gordo Live-Tracker laeuft auf http://${host}:${port}`);
  });

  const shutdown = () => {
    app.close().then(() => process.exit(0));
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
