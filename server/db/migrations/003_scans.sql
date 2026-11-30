-- 003_scans: security scans and their findings.
-- A scan runs in the background: queued -> running -> done | failed.

CREATE TABLE scans (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  kind        text        NOT NULL CHECK (kind IN ('project', 'text')),
  project_id  bigint      REFERENCES projects (id) ON DELETE CASCADE,   -- NULL for text scans
  target      text        NOT NULL CHECK (char_length(target) BETWEEN 1 AND 300),
  status      text        NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'running', 'done', 'failed')),
  risk_score  integer     CHECK (risk_score BETWEEN 0 AND 100),
  summary     jsonb       NOT NULL DEFAULT '{}',
  error       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  started_at  timestamptz,
  finished_at timestamptz,
  CHECK ((kind = 'project') = (project_id IS NOT NULL))
);
CREATE INDEX scans_project_id_idx ON scans (project_id, created_at DESC);

CREATE TABLE findings (
  id         bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  scan_id    bigint      NOT NULL REFERENCES scans (id) ON DELETE CASCADE,
  severity   text        NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'info')),
  rule_id    text        NOT NULL,
  package    text,
  file       text,
  line       integer,
  snippet    text        CHECK (char_length(snippet) <= 400),
  message    text        NOT NULL CHECK (char_length(message) <= 1000),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX findings_scan_id_idx ON findings (scan_id);
