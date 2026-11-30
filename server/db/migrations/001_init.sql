-- 001_init: projects and their dependencies.
-- Scanner tables (package_versions, scans, findings) arrive in later migrations.

-- Keeps updated_at current on every UPDATE.
CREATE OR REPLACE FUNCTION set_updated_at() RETURNS trigger AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------------
-- projects
-- ---------------------------------------------------------------------------
CREATE TABLE projects (
  id          bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 100),
  description text        NOT NULL DEFAULT '' CHECK (char_length(description) <= 1000),
  ecosystem   text        NOT NULL DEFAULT 'npm' CHECK (ecosystem IN ('npm')),
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);

-- Project names are unique regardless of case ("API" and "api" clash).
CREATE UNIQUE INDEX projects_name_lower_key ON projects (lower(name));
-- Default list order: most recently touched first.
CREATE INDEX projects_updated_at_idx ON projects (updated_at DESC, id DESC);

CREATE TRIGGER projects_set_updated_at
  BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------------------------------------------------------------------------
-- dependencies
-- ---------------------------------------------------------------------------
CREATE TABLE dependencies (
  id           bigint      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  project_id   bigint      NOT NULL REFERENCES projects (id) ON DELETE CASCADE,
  name         text        NOT NULL CHECK (char_length(name) BETWEEN 1 AND 214),
  version_spec text        NOT NULL CHECK (char_length(version_spec) BETWEEN 1 AND 100),
  dep_type     text        NOT NULL DEFAULT 'prod' CHECK (dep_type IN ('prod', 'dev')),
  notes        text        NOT NULL DEFAULT '' CHECK (char_length(notes) <= 1000),
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  -- One entry per package per project. Its index also serves "WHERE project_id = ?".
  CONSTRAINT dependencies_project_name_key UNIQUE (project_id, name)
);

-- "Which projects use package X?" (needed by the version checker / scanner).
CREATE INDEX dependencies_name_idx ON dependencies (name);

CREATE TRIGGER dependencies_set_updated_at
  BEFORE UPDATE ON dependencies
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- Adding, editing or removing a dependency counts as activity on its project,
-- so the project moves to the top of the "recently updated" list.
CREATE OR REPLACE FUNCTION touch_parent_project() RETURNS trigger AS $$
DECLARE
  pid bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    pid := OLD.project_id;
  ELSE
    pid := NEW.project_id;
  END IF;
  -- When the project itself is being deleted (cascade), this matches no row.
  UPDATE projects SET updated_at = now() WHERE id = pid;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER dependencies_touch_parent_project
  AFTER INSERT OR UPDATE OR DELETE ON dependencies
  FOR EACH ROW EXECUTE FUNCTION touch_parent_project();
