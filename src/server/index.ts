import { serve } from '@hono/node-server';
import { createDatabase } from './db/database.js';
import { createRepositories } from './db/repositories.js';
import { ADAPTER_REGISTRY } from './scrapers/index.js';
import { ScrapeCoordinator } from './services/scrape-coordinator.js';
import { createApp } from './app.js';

const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 3000);
const DB_PATH = process.env.DB_PATH || 'data/jobs.db';

const db = createDatabase(DB_PATH);
const repos = createRepositories(db);
const coordinator = new ScrapeCoordinator(repos, ADAPTER_REGISTRY);
const app = createApp({ repos, coordinator });

serve({ fetch: app.fetch, hostname: HOST, port: PORT }, () => {
  console.log(`Job Radar server listening on http://${HOST}:${PORT}`);
});
