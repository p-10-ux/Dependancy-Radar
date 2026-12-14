-- 005_user_roles: add role column ('user' | 'admin') to users.

ALTER TABLE users
  ADD COLUMN role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));
