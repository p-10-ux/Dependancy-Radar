# Dependency Radar

Track the packages used across your projects, and (soon) flag outdated or risky ones.

**Stack:** Node.js 24+ · Express 5 · PostgreSQL · vanilla HTML/CSS/JS (no build step)

## Setup

```bash
npm install
cp .env.example .env          # then edit DATABASE_URL / TEST_DATABASE_URL
createdb dependency_radar
createdb dependency_radar_test
npm run migrate               # create tables
npm run seed                  # optional sample data
npm run dev                   # http://localhost:3000 (restarts on file changes)
```

| Script | What it does |
|---|---|
| `npm start` / `npm run dev` | Run the server (dev = auto-restart) |
| `npm run migrate` | Apply new `server/db/migrations/*.sql` files in order |
| `npm run seed` | Insert sample projects if the database is empty |
| `npm run seed:reset` | Wipe all projects and re-insert the sample data |
| `npm test` | Run the API tests against `TEST_DATABASE_URL` |

## Live demo console

With the server running, open http://localhost:3000. Each card sends one real API request
(health check, then create → read → update → delete, plus a validation error and a conflict)
and shows the response. Ids created along the way are reused in later steps. **Run next step**
walks through them in order, and **Reset demo** deletes any leftover "Demo App" project.
Plain HTML with no CSS: `public/index.html` plus `public/demo.js` (the script is a separate
file because the Content-Security-Policy blocks inline scripts).

## API

All responses are JSON. Success: `{ "data": ... }` (lists add `"meta"`).
Errors: `{ "error": { "code", "message", "fields"? } }`.

| Method | Path | Notes |
|---|---|---|
| GET | `/api/health` | Database status and latency |
| GET | `/api/projects?search=&page=&limit=` | Newest activity first, includes `dependencyCount` |
| POST | `/api/projects` | `{ name, description?, ecosystem? }` |
| GET | `/api/projects/:id` | Project plus `dependencies[]` |
| PATCH | `/api/projects/:id` | Any of `name`, `description`, `ecosystem` |
| DELETE | `/api/projects/:id` | Also deletes its dependencies |
| GET | `/api/projects/:id/dependencies` | Production first, then dev, A–Z |
| POST | `/api/projects/:id/dependencies` | One `{ name, versionSpec, depType?, notes? }` or an array (max 500, all-or-nothing) |
| GET | `/api/dependencies/:id` | |
| PATCH | `/api/dependencies/:id` | Any of `name`, `versionSpec`, `depType`, `notes` |
| DELETE | `/api/dependencies/:id` | |

Validation rules: package names follow npm's naming rules (lowercase, optional `@scope/`).
`versionSpec` must be a semver version or range (`19.1.0`, `^19.1.0`, `~5.1`, `>=1.8 <2`, `6.x`, `*`).
`depType` is `prod` or `dev`.

## Layout

```
server/
  config/env.js        environment + .env loading
  db/                  pg pool, migration runner, migrations/*.sql, seed
  repositories/        all SQL (parameterized queries only)
  validators/          request validation
  routes/              HTTP handlers
  middleware/          errors, security headers, logging
public/                static frontend (live demo console)
tests/                 node:test API tests
```
