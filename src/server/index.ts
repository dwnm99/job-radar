import { serve } from '@hono/node-server';
import { createDatabase } from './db/database.js';
import { createRepositories } from './db/repositories.js';
import { ADAPTER_REGISTRY } from './scrapers/index.js';
import { ScrapeCoordinator } from './services/scrape-coordinator.js';
import { createApp } from './app.js';

const HOST = process.env.HOST || '127.0.0.1';
const rawPort = process.env.PORT?.trim();
const parsedPort = rawPort ? Number(rawPort) : NaN;
const PORT = Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
const DB_PATH = process.env.DB_PATH || 'data/jobs.db';

const db = createDatabase(DB_PATH);
const repos = createRepositories(db);
const coordinator = new ScrapeCoordinator(repos, ADAPTER_REGISTRY);
const app = createApp({ repos, coordinator, onShutdown: () => shutdown() });

const server = serve({ fetch: app.fetch, hostname: HOST, port: PORT }, () => {
  console.log(`Job Radar server listening on http://${HOST}:${PORT}`);
});

let shuttingDown = false;
let dbClosed = false;

function closeDb(): void {
  if (dbClosed) return;
  dbClosed = true;
  db.close();
}

function shutdown(): void {
  if (shuttingDown) return;
  shuttingDown = true;
  try {
    coordinator.cancelCurrent();
  } finally {
    server.close(() => {
      closeDb();
      process.exit(0);
    });
    if ('closeAllConnections' in server && typeof server.closeAllConnections === 'function') {
      server.closeAllConnections();
    }
    setTimeout(() => {
      closeDb();
      process.exit(0);
    }, 2000).unref();
  }
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
