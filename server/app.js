import path from 'node:path';
import express from 'express';
import { config, rootDir } from './config/env.js';
import { apiNotFound, errorHandler } from './middleware/errorHandler.js';
import { pageAuthGate, requireAuth } from './middleware/auth.js';
import { requestLogger, securityHeaders } from './middleware/http.js';
import healthRoutes from './routes/health.js';
import projectRoutes from './routes/projects.js';
import dependencyRoutes from './routes/dependencies.js';
import versionRoutes from './routes/versions.js';
import scanRoutes from './routes/scans.js';
import dashboardRoutes from './routes/dashboard.js';
import authRoutes from './routes/auth.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');

  app.use(securityHeaders);
  app.use(pageAuthGate);

  // Frontend: plain static files from /public (no build step).
  // Long browser caching only in production; in development an edited JS file must show up on reload.
  app.use(express.static(path.join(rootDir, 'public'), { extensions: ['html'], maxAge: config.nodeEnv === 'production' ? '1h' : 0 }));

  const api = express.Router();
  if (!config.isTest) api.use(requestLogger);
  api.use(express.json({ limit: '200kb' }));
  api.use(healthRoutes, authRoutes);
  api.use(['/projects', '/dependencies', '/scans', '/dashboard', '/packages'], requireAuth);
  api.use(projectRoutes, dependencyRoutes, versionRoutes, scanRoutes, dashboardRoutes);
  api.use(apiNotFound);

  app.use('/api', api);
  app.use(errorHandler);
  return app;
}
