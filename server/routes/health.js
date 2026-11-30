import { Router } from 'express';
import { checkHealth } from '../db/pool.js';

const router = Router();

// GET /api/health — is the API up and can it reach PostgreSQL?
router.get('/health', async (req, res) => {
  try {
    const { latencyMs } = await checkHealth();
    res.json({ status: 'ok', database: { status: 'up', latencyMs } });
  } catch (err) {
    res.status(503).json({ status: 'degraded', database: { status: 'down', error: err.code ?? 'UNKNOWN' } });
  }
});

export default router;
