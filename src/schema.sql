-- Dual-Channel Domain Data-Isolation — illustrative supporting data model.
-- Companion to DEFENSIVE-PUBLICATION.md Section 8. PostgreSQL dialect.
-- AGPL-3.0-or-later or a commercial license from Gus IT LLC. Copyright 2026 Gus IT LLC (Florida, USA).
--
-- The isolation contract is largely code-resident (the facade deny check and the
-- read-channel compiler). These two small structures support it: an indirection
-- map for relation-name resolution, and an append-only audit of isolation events.

-- Indirection map: logical domain.resource -> physical relation + tenant column.
-- The read-channel compiler resolves names through THIS table, never by
-- interpolating caller-supplied strings into SQL. (R7)
CREATE TABLE IF NOT EXISTS relation_directory (
  domain                 VARCHAR(100) NOT NULL,
  resource               VARCHAR(100) NOT NULL,
  physical_relation      VARCHAR(300) NOT NULL,          -- e.g. crm."leads"
  tenant_column          VARCHAR(100) NOT NULL DEFAULT 'user_id',
  cross_domain_readable  BOOLEAN      NOT NULL DEFAULT false,
  registered_at          TIMESTAMPTZ  NOT NULL DEFAULT now(),
  PRIMARY KEY (domain, resource)
);

-- Append-only audit of isolation events: every foreign-schema denial, every
-- mutation-keyword rejection, and every compiled cross-domain read. (R13)
CREATE TABLE IF NOT EXISTS isolation_audit (
  id              BIGSERIAL PRIMARY KEY,
  event_type      VARCHAR(64)  NOT NULL,                 -- foreign-schema-deny | mutation-reject | cross-domain-read
  actor           VARCHAR(255) NOT NULL,                 -- caller schema or principal
  source_schema   VARCHAR(100),
  target_schemas  TEXT[]       NOT NULL DEFAULT '{}',
  reason          TEXT,
  at              TIMESTAMPTZ  NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_isolation_audit_at ON isolation_audit (at DESC);
CREATE INDEX IF NOT EXISTS idx_isolation_audit_type ON isolation_audit (event_type);

-- Example registrations (illustrative; adding a domain inserts ROWS only —
-- it never alters these tables or the resolver/compiler code).
INSERT INTO relation_directory (domain, resource, physical_relation, tenant_column, cross_domain_readable)
VALUES
  ('crm',     'leads',    'crm."leads"',        'user_id', true),
  ('finance', 'invoices', 'finance."invoices"', 'user_id', true),
  ('comms',   'emails',   'comms."emails"',     'user_id', false)
ON CONFLICT (domain, resource) DO NOTHING;
