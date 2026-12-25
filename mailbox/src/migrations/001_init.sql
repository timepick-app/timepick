CREATE TABLE installations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  label TEXT NOT NULL UNIQUE CHECK (label ~ '^[a-z0-9][a-z0-9-]{0,49}$'),
  token_hash BYTEA NOT NULL UNIQUE,
  blocked_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_installations_created_at ON installations (created_at);

-- Suivi des dépôts : jamais le message ni le contexte.
CREATE TABLE deliveries (
  installation_id UUID NOT NULL REFERENCES installations (id),
  feedback_id UUID NOT NULL,
  -- Réclamation en cours ; abandonnée au-delà de deux minutes.
  claim_id UUID,
  claimed_at TIMESTAMPTZ,
  -- Dernier essai de dépôt : base des plafonds.
  attempted_at TIMESTAMPTZ,
  -- Posés AVANT l'appel de création : la création a pu réussir sans que son numéro soit enregistré.
  issue_started_at TIMESTAMPTZ,
  issue_number INTEGER,
  comment_started_at TIMESTAMPTZ,
  comment_id BIGINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  delivered_at TIMESTAMPTZ,
  erase_requested_at TIMESTAMPTZ,
  erased_at TIMESTAMPTZ,
  PRIMARY KEY (installation_id, feedback_id)
);

CREATE INDEX idx_deliveries_attempted_at ON deliveries (attempted_at);

CREATE TABLE settings (
  id BOOLEAN PRIMARY KEY DEFAULT true CHECK (id),
  registrations_open BOOLEAN NOT NULL DEFAULT true
);

INSERT INTO settings DEFAULT VALUES;
