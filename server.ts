import cors from 'cors';
import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { runSlaMonitorSweep } from './server/agents/escalationEngine.ts';
import { HotelRepository, initDatabase } from './server/db/database.ts';
import { seedDatabaseIfEmpty } from './server/db/seed.ts';
import { attachLiveVoiceServer } from './server/live/liveVoiceBridge.ts';
import { attachStaffEventsServer } from './server/notifications/pushService.ts';
import { createApiRouter } from './server/routes/api.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export function createApp(options?: { dbPath?: string }) {
  const db = initDatabase(options?.dbPath);
  seedDatabaseIfEmpty(db);
  const repo = new HotelRepository(db);

  const app = express();
  const allowedOrigins = new Set<string>([
    'http://localhost:3000',
    'http://localhost:3001',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001',
  ]);
  if (process.env.APP_URL) {
    allowedOrigins.add(process.env.APP_URL.replace(/\/$/, ''));
  }

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || allowedOrigins.has(origin.replace(/\/$/, ''))) {
          callback(null, true);
          return;
        }
        // Allow AI Studio preview origins on same host
        if (origin.endsWith('.run.app')) {
          callback(null, true);
          return;
        }
        callback(null, false);
      },
      methods: ['GET', 'POST', 'PATCH', 'DELETE', 'OPTIONS'],
      allowedHeaders: ['Content-Type', 'Authorization'],
    })
  );

  app.use(express.json({ limit: '15mb' }));
  app.use('/api', createApiRouter(repo));

  // Ensure Service Worker always reloads cleanly and is authorized for root scope
  app.use('/sw.js', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Service-Worker-Allowed', '/');
    next();
  });

  return { app, repo, db };
}

async function startServer() {
  const port = Number(process.env.PORT || 3000);
  const isProd = process.env.NODE_ENV === 'production';
  const { app, repo } = createApp();

  // Background SLA breach monitor (sweeps every 15 seconds)
  const slaTimer = setInterval(() => {
    try {
      runSlaMonitorSweep(repo);
    } catch (err) {
      console.error('[SLA Monitor] Sweep error:', err);
    }
  }, 15_000);
  slaTimer.unref();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        ws: false,
      },
      appType: 'spa',
    });

    // Serve a clean /@vite/client module without opening a doomed HMR WebSocket
    app.get('/@vite/client', (_req, res) => {
      res.type('application/javascript').send(`
const sheetsMap = new Map();

export function updateStyle(id, content) {
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement('style');
    style.setAttribute('type', 'text/css');
    style.setAttribute('data-vite-dev-id', id);
    style.textContent = content;
    document.head.appendChild(style);
    sheetsMap.set(id, style);
  } else {
    style.textContent = content;
  }
}

export function removeStyle(id) {
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}

export function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}

export function injectQuery(url, queryToInject) {
  if (!url.startsWith('.') && !url.startsWith('/')) return url;
  const pathname = url.replace(/[?#].*$/, '');
  const search = url.slice(pathname.length);
  const hashIdx = search.indexOf('#');
  const query = hashIdx === -1 ? search : search.slice(0, hashIdx);
  const hash = hashIdx === -1 ? '' : search.slice(hashIdx);
  return pathname + (query ? query + '&' : '?') + queryToInject + hash;
}

export class ErrorOverlay extends HTMLElement {}
`);
    });

    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build first.');
      }
    });
  }

  const httpServer = http.createServer(app);
  attachLiveVoiceServer(httpServer, repo);
  attachStaffEventsServer(httpServer, repo);

  httpServer.listen(port, '0.0.0.0', () => {
    console.log(
      `[Lumière] Full-stack server running on http://0.0.0.0:${port} (${isProd ? 'production' : 'development'})`
    );
  });
}

// Only start listening when invoked as entrypoint
const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('[Lumière] Fatal startup error:', err);
    process.exit(1);
  });
}
