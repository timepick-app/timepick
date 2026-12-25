-- Les retours sont gardés ici, plus sur GitHub.

-- Un dépôt est désormais une seule transaction : plus de réclamation ni
-- d'avancement à reprendre.
DROP INDEX idx_deliveries_attempted_at;

-- Dépôts d'avant. Jamais aboutis : oubliés, l'installation les renverra et ils
-- seront rangés ici. Aboutis : ils gardent leur numéro, comme un retour traité.
DELETE FROM deliveries WHERE delivered_at IS NULL AND erase_requested_at IS NULL;
UPDATE deliveries SET erased_at = COALESCE(erased_at, erase_requested_at);

ALTER TABLE deliveries RENAME COLUMN issue_number TO number;
ALTER TABLE deliveries
  DROP COLUMN claim_id,
  DROP COLUMN claimed_at,
  DROP COLUMN attempted_at,
  DROP COLUMN issue_started_at,
  DROP COLUMN comment_started_at,
  DROP COLUMN comment_id,
  DROP COLUMN erase_requested_at,
  ADD CONSTRAINT deliveries_number_key UNIQUE (number);

CREATE INDEX idx_deliveries_created_at ON deliveries (created_at);

-- Suite des numéros déjà affichés par les installations.
CREATE SEQUENCE delivery_number AS INTEGER OWNED BY deliveries.number;
SELECT setval('delivery_number', (SELECT COALESCE(max(number), 0) + 1 FROM deliveries), false);

-- Seul contenu gardé par ce service. Table à part : ses lignes sont exclues des
-- sauvegardes, pour qu'un message effacé n'y survive pas.
CREATE TABLE messages (
  installation_id UUID NOT NULL,
  feedback_id UUID NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('bug', 'idea')),
  message TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL,
  context JSONB NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- E-mail d'alerte parti.
  alerted_at TIMESTAMPTZ,
  PRIMARY KEY (installation_id, feedback_id),
  FOREIGN KEY (installation_id, feedback_id) REFERENCES deliveries ON DELETE CASCADE
);

CREATE INDEX idx_messages_unalerted ON messages (created_at) WHERE alerted_at IS NULL;

ALTER TABLE settings ADD COLUMN last_alert_at TIMESTAMPTZ; -- Dernier essai d'alerte.

-- Sessions de la page de lecture ; jeton gardé haché.
CREATE TABLE sessions (
  token_hash BYTEA PRIMARY KEY,
  expires_at TIMESTAMPTZ NOT NULL
);
