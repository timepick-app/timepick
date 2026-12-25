-- Erreurs techniques transmises à GlitchTip. Aucun contenu : seulement des
-- compteurs horaires, séparés des plafonds des retours.
ALTER TABLE installations
  -- Projet GlitchTip propre à l'installation ; NULL = projet commun.
  ADD COLUMN glitchtip_dsn TEXT;

CREATE TABLE error_counts (
  installation_id UUID NOT NULL REFERENCES installations (id),
  hour TIMESTAMPTZ NOT NULL,
  count INTEGER NOT NULL,
  PRIMARY KEY (installation_id, hour)
);

CREATE INDEX idx_error_counts_hour ON error_counts (hour);
