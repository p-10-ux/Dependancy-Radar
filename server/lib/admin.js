import { config } from '../config/env.js';
import { hashPassword } from './auth.js';
import * as users from '../repositories/userRepository.js';

/** Ensure at least one admin user exists in the database. */
export async function ensureAdminUser() {
  if (await users.hasAdmin()) return null;
  const existing = await users.findByEmail(config.admin.email);
  if (existing) return null;
  const passwordHash = await hashPassword(config.admin.password);
  return users.createUser({
    name: config.admin.name,
    email: config.admin.email,
    passwordHash,
    role: 'admin',
  });
}
