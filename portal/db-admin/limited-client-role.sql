-- Apply as the owner of the existing Cortelis portal schema. Do not put a
-- password here. Provision a password separately through a secret-safe
-- administrative connection. The runtime login must NOT be a Neon admin.
BEGIN;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'cortelis_client_runtime') THEN
    CREATE ROLE cortelis_client_runtime NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  END IF;
  IF EXISTS (
    SELECT FROM pg_roles WHERE rolname = 'cortelis_client_runtime'
      AND (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
  ) THEN RAISE EXCEPTION 'The client runtime role must not be an administrator'; END IF;
  IF EXISTS (
    SELECT FROM pg_auth_members m JOIN pg_roles r ON r.oid=m.member
    WHERE r.rolname='cortelis_client_runtime'
  ) THEN RAISE EXCEPTION 'The client runtime role must not inherit another role'; END IF;
END $$;

GRANT USAGE ON SCHEMA public TO cortelis_client_runtime;
GRANT SELECT, INSERT, UPDATE (name,password) ON public.users TO cortelis_client_runtime;
GRANT SELECT, INSERT, DELETE ON public.sessions TO cortelis_client_runtime;
GRANT SELECT, DELETE ON public.invites TO cortelis_client_runtime;
GRANT SELECT, INSERT, UPDATE ("clientId",data) ON public.records TO cortelis_client_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.limits TO cortelis_client_runtime;

-- RLS applies to the non-owner client role. The workspace continues to use
-- the existing schema owner connection; do not FORCE row-level security.
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invites ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.records ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.limits ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS cortelis_client_users ON public.users;
CREATE POLICY cortelis_client_users ON public.users TO cortelis_client_runtime
  USING (role='client') WITH CHECK (role='client');
DROP POLICY IF EXISTS cortelis_client_sessions ON public.sessions;
CREATE POLICY cortelis_client_sessions ON public.sessions TO cortelis_client_runtime
  USING (EXISTS (SELECT 1 FROM public.users u WHERE u.id=sessions."userId" AND u.role='client'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.users u WHERE u.id=sessions."userId" AND u.role='client'));
DROP POLICY IF EXISTS cortelis_client_invites ON public.invites;
CREATE POLICY cortelis_client_invites ON public.invites TO cortelis_client_runtime
  USING ("clientId" IS NOT NULL);
DROP POLICY IF EXISTS cortelis_client_limits ON public.limits;
CREATE POLICY cortelis_client_limits ON public.limits TO cortelis_client_runtime
  USING (key LIKE 'client-%') WITH CHECK (key LIKE 'client-%');
DROP POLICY IF EXISTS cortelis_client_read ON public.records;
CREATE POLICY cortelis_client_read ON public.records FOR SELECT TO cortelis_client_runtime
  USING ("clientId" IS NOT NULL AND (
    kind IN ('clients','appointments')
    OR (kind='careReports' AND data->>'publishedAt' IS NOT NULL)
    OR (kind='tickets' AND data->>'source'='portal')
    OR (kind='messages' AND data->>'internal'='false')
    OR (kind='documents' AND (data->>'status' IN ('sent','paid')
          OR (data->>'status'='ready' AND data->>'kind'='receipt')))
  ));
DROP POLICY IF EXISTS cortelis_client_insert ON public.records;
CREATE POLICY cortelis_client_insert ON public.records FOR INSERT TO cortelis_client_runtime
  WITH CHECK ("clientId" IS NOT NULL AND "emailId" IS NULL AND (
    (kind='tickets' AND data->>'source'='portal' AND data->>'status'='open')
    OR (kind='messages' AND data->>'internal'='false' AND NOT(data ? 'deliveryKey'))
    OR (kind='appointments' AND data->>'status'='requested')
  ));
DROP POLICY IF EXISTS cortelis_client_ticket_update ON public.records;
CREATE POLICY cortelis_client_ticket_update ON public.records FOR UPDATE TO cortelis_client_runtime
  USING ("clientId" IS NOT NULL AND kind='tickets' AND data->>'source'='portal')
  WITH CHECK ("clientId" IS NOT NULL AND kind='tickets' AND data->>'source'='portal' AND data->>'status'='open');
COMMIT;
