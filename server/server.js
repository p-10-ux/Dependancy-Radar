import { createApp } from './app.js';
import { config } from './config/env.js';
import { checkHealth, closePool } from './db/pool.js';
import { ensureAdminUser } from './lib/admin.js';
import { failInterrupted } from './repositories/scanRepository.js';

const app = createApp();

const server = app.listen(config.port, (err) => {
  if (err) {
    console.error(`Could not start on port ${config.port}: ${err.message}`);
    process.exit(1);
  }
  console.log(`Dependency Radar running at http://localhost:${config.port}`);
});

// Report database status at boot so a bad DATABASE_URL is obvious immediately.
checkHealth()
  .then(({ latencyMs }) => console.log(`[db] connected (${latencyMs}ms)`))
  // Scans run in this process; any left "running" by a previous process can never finish.
  .then(() => failInterrupted())
  .then((n) => n && console.log(`[scans] marked ${n} interrupted scan(s) as failed`))
  .then(() => ensureAdminUser())
  .then((admin) => admin && console.log(`[auth] seeded admin user (${admin.email})`))
  .catch((err) => console.error(`[db] cannot connect: ${err.message} — check DATABASE_URL in .env`));

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`\n${signal} received, shutting down…`);
  server.close();
  server.closeIdleConnections();
  await closePool().catch(() => {});
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
