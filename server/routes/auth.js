import { Router } from 'express';
import { config } from '../config/env.js';
import { AppError } from '../lib/errors.js';
import {
  generateSessionToken,
  hashPassword,
  hashSessionToken,
  parseCookies,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  verifyPassword,
} from '../lib/auth.js';
import * as users from '../repositories/userRepository.js';
import { validateLogin, validateSignup } from '../validators/authValidator.js';

const router = Router();

function cookieOptions(maxAge) {
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: config.nodeEnv === 'production',
    path: '/',
    maxAge,
  };
}

async function issueSession(res, userId) {
  const token = generateSessionToken();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
  await users.createSession({ userId, tokenHash: hashSessionToken(token), expiresAt });
  res.cookie(SESSION_COOKIE, token, cookieOptions(SESSION_TTL_MS));
}

router.post('/auth/signup', async (req, res) => {
  const { name, email, password } = validateSignup(req.body);
  const passwordHash = await hashPassword(password);
  const user = await users.createUser({ name, email, passwordHash });
  await issueSession(res, user.id);
  res.status(201).json({ data: { user } });
});

router.post('/auth/login', async (req, res) => {
  const { email, password } = validateLogin(req.body);
  const row = await users.findByEmail(email);
  const valid = row && (await verifyPassword(password, row.password_hash));
  if (!valid) {
    throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
  }
  await issueSession(res, Number(row.id));
  res.json({
    data: {
      user: { id: Number(row.id), name: row.name, email: row.email, role: row.role, createdAt: row.created_at },
    },
  });
});

router.post('/auth/logout', async (req, res) => {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (token) await users.deleteSession(hashSessionToken(token));
  res.clearCookie(SESSION_COOKIE, cookieOptions(0));
  res.status(204).end();
});

router.get('/auth/me', async (req, res) => {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  const user = token ? await users.findSessionUser(hashSessionToken(token)) : null;
  res.json({ data: { user } });
});

export default router;
