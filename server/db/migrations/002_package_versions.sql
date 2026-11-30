-- 002_package_versions: cache of npm registry metadata, one row per package name.
-- Shared across projects: "react" is fetched once no matter how many projects use it.
-- Rows older than 12 hours are refreshed on the next check (see services/versionChecker.js).

CREATE TABLE package_versions (
  name                text        PRIMARY KEY CHECK (char_length(name) BETWEEN 1 AND 214),
  latest_version      text,                                  -- dist-tags.latest; NULL if unknown
  versions            jsonb       NOT NULL DEFAULT '[]',     -- every published version (for semver.maxSatisfying)
  deprecated          text,                                  -- deprecation message of the latest version, if any
  deprecated_versions jsonb       NOT NULL DEFAULT '{}',     -- { "1.2.3": "message" } for deprecated versions only
  published_at        timestamptz,                           -- when the latest version was published
  checked_at          timestamptz NOT NULL DEFAULT now(),
  fetch_error         text                                   -- e.g. 'NOT_FOUND' when the package doesn't exist
);
