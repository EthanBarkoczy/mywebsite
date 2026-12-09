-- This is the first Postgres schema. Do not run it against an application
-- database that has already been made by a different portal project.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'client')),
  "clientId" TEXT,
  password TEXT NOT NULL,
  CHECK ((role = 'owner' AND "clientId" IS NULL) OR (role = 'client' AND "clientId" IS NOT NULL))
);
CREATE UNIQUE INDEX one_owner ON users(role) WHERE role = 'owner';
CREATE UNIQUE INDEX one_client_login ON users("clientId") WHERE role = 'client';

CREATE TABLE sessions (
  token TEXT PRIMARY KEY,
  "userId" TEXT NOT NULL REFERENCES users(id),
  expires BIGINT NOT NULL
);
CREATE INDEX sessions_user ON sessions("userId");
CREATE INDEX sessions_expiry ON sessions(expires);

CREATE TABLE invites (
  token TEXT PRIMARY KEY,
  "clientId" TEXT UNIQUE NOT NULL,
  expires BIGINT NOT NULL
);

-- Keep the scope columns outside the JSON so requests can be filtered before
-- decoding. The API, not a browser-supplied ID, decides the allowed scope.
CREATE TABLE records (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  "clientId" TEXT,
  data JSONB NOT NULL,
  created TEXT NOT NULL,
  "emailId" TEXT UNIQUE,
  seq BIGINT GENERATED ALWAYS AS IDENTITY
);
CREATE INDEX record_scope ON records(kind, "clientId", created DESC, seq DESC);
CREATE INDEX records_kind_order ON records(kind, created DESC, seq DESC);

CREATE TABLE counters (kind TEXT PRIMARY KEY, value INTEGER NOT NULL);
CREATE TABLE limits (key TEXT PRIMARY KEY, hits INTEGER NOT NULL, expires BIGINT NOT NULL);
CREATE INDEX limits_expiry ON limits(expires);
