import { AppError } from '../lib/errors.js';
import { hashSessionToken, parseCookies, SESSION_COOKIE } from '../lib/auth.js';
import * as users from '../repositories/userRepository.js';

const PROTECTED_PAGES = new Set([
  '/projects',
  '/projects.html',
  '/project',
  '/project.html',
  '/dashboard',
  '/dashboard.html',
  '/scan',
  '/scan.html',
]);

/** Look up the signed-in user from the session cookie (or null). */
export async function resolveSessionUser(req) {
  const token = parseCookies(req.headers.cookie)[SESSION_COOKIE];
  if (!token) return null;
  return users.findSessionUser(hashSessionToken(token));
}

/** Reject unauthenticated API requests with 401. */
export async function requireAuth(req, res, next) {
  const user = await resolveSessionUser(req);
  if (!user) throw new AppError(401, 'UNAUTHENTICATED', 'Sign in required');
  req.user = user;
  next();
}

/**
 * Gate static HTML pages behind authentication:
 * - Unauthenticated requests to protected pages redirect to `/` (the login/signup landing page).
 * - Authenticated requests to `/` redirect to `/projects.html`.
 * - Legacy `/login` or `/login.html` redirects to `/`.
 */
export async function pageAuthGate(req, res, next) {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const p = req.path;
  if (p === '/login' || p === '/login.html') {
    return res.redirect(302, '/');
  }
  if (p === '/' || p === '/index.html') {
    const user = await resolveSessionUser(req);
    if (user) return res.redirect(302, '/projects.html');
    return next();
  }
  if (PROTECTED_PAGES.has(p)) {
    const user = await resolveSessionUser(req);
    if (!user) {
      const nextUrl = req.originalUrl && req.originalUrl.startsWith('/') && !req.originalUrl.startsWith('//')
        ? req.originalUrl
        : '/projects.html';
      return res.redirect(302, `/?next=${encodeURIComponent(nextUrl)}`);
    }
  }
  return next();
}
