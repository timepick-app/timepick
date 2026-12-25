-- Accord de l'administrateur et transmission des retours à l'équipe TimePick
-- par la boîte aux lettres (remplace le transfert direct vers GitHub de 054).
--
-- 1. `sharing_consents` : journal en ajout seul des réponses d'un
--    administrateur. La dernière ligne d'un choix (`purpose`) fait foi, les
--    autres gardent la preuve de l'accord. `version` : version du texte lu.
--    `answered_at` est l'heure réelle de l'écriture (`clock_timestamp`), prise
--    sous verrou : un refus est toujours postérieur aux retours reçus avant lui.
--
-- 2. `mailbox_registrations` : une ligne par inscription auprès de la boîte,
--    jamais écrasée. `label` et `token_encrypted` arrivent ensemble ; une seule
--    ligne peut attendre son inscription.
--
-- 3. `feedback` : étiquette sous laquelle l'envoi a été tenté (posée AVANT
--    l'appel), prochain essai, date d'abandon. Aucun accord ne couvre les
--    retours en attente ou en échec : ils ne partiront pas. Le numéro de ticket
--    n'est plus unique : il vient d'un service extérieur.
--
-- 4. `feedback_erasures` : copies à faire effacer. Aucune donnée personnelle.
--    Le déclencheur inscrit la demande quand un retour disparaît, quelle que
--    soit la voie (compte supprimé seul ou en lot, cascade, SQL manuel), dans
--    la même transaction.

CREATE TABLE IF NOT EXISTS sharing_consents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  purpose VARCHAR(32) NOT NULL,
  version INTEGER NOT NULL,
  granted BOOLEAN NOT NULL,
  answered_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
  answered_by UUID,
  CONSTRAINT sharing_consents_purpose_check CHECK (purpose IN ('feedback')),
  CONSTRAINT sharing_consents_version_check CHECK (version > 0),
  CONSTRAINT fk_sharing_consents_answered_by
    FOREIGN KEY (answered_by) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_sharing_consents_purpose ON sharing_consents(purpose, id DESC);
CREATE INDEX IF NOT EXISTS idx_sharing_consents_answered_by
  ON sharing_consents(answered_by) WHERE answered_by IS NOT NULL;

CREATE TABLE IF NOT EXISTS mailbox_registrations (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  label VARCHAR(64) UNIQUE,
  token_encrypted TEXT,
  registered_at TIMESTAMPTZ,
  unreadable_since TIMESTAMPTZ,
  last_refusal VARCHAR(32),
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_at TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  sends_paused_until TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT mailbox_registrations_complete_check
    CHECK ((label IS NULL) = (token_encrypted IS NULL) AND (label IS NULL) = (registered_at IS NULL)),
  CONSTRAINT mailbox_registrations_last_refusal_check
    CHECK (last_refusal IN ('INSTALLATION_BLOCKED', 'REGISTRATION_CLOSED', 'UNKNOWN_TOKEN'))
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_mailbox_registrations_one_pending
  ON mailbox_registrations ((label IS NULL)) WHERE label IS NULL;

ALTER TABLE feedback
  ADD COLUMN IF NOT EXISTS forward_label VARCHAR(64),
  ADD COLUMN IF NOT EXISTS forward_next_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS forward_until TIMESTAMPTZ;
ALTER TABLE feedback DROP CONSTRAINT IF EXISTS feedback_github_issue_number_key;
UPDATE feedback SET forward_status = 'disabled' WHERE forward_status IN ('pending', 'sending', 'failed');

CREATE TABLE IF NOT EXISTS feedback_erasures (
  feedback_id UUID NOT NULL,
  label VARCHAR(64) NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  claimed_at TIMESTAMPTZ,
  next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  blocked_reason VARCHAR(32),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (feedback_id, label),
  CONSTRAINT feedback_erasures_blocked_reason_check
    CHECK (blocked_reason IN ('UNKNOWN_TOKEN', 'TOKEN_UNREADABLE'))
);

CREATE OR REPLACE FUNCTION request_feedback_erasure() RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO feedback_erasures (feedback_id, label)
  VALUES (OLD.id, OLD.forward_label)
  ON CONFLICT DO NOTHING;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS request_feedback_erasure ON feedback;
CREATE TRIGGER request_feedback_erasure
  BEFORE DELETE ON feedback
  FOR EACH ROW
  WHEN (OLD.forward_label IS NOT NULL)
  EXECUTE FUNCTION request_feedback_erasure();

COMMENT ON TABLE sharing_consents IS
  'Réponses des administrateurs à « Aider à améliorer TimePick » : journal en ajout seul, la dernière ligne d''un choix fait foi.';
COMMENT ON TABLE mailbox_registrations IS
  'Inscriptions de l''instance auprès de la boîte aux lettres de l''équipe TimePick ; laissez-passer chiffré par ENCRYPTION_KEY.';
COMMENT ON COLUMN mailbox_registrations.next_attempt_at IS
  'Inscription en attente : prochain essai. Installation bloquée : prochaine vérification.';
COMMENT ON TABLE feedback_erasures IS
  'Copies de retours à faire effacer par la boîte aux lettres, sans donnée personnelle ; ligne supprimée une fois l''effacement confirmé.';
COMMENT ON COLUMN feedback.forward_status IS
  'Transmission à l''équipe TimePick, pilotée par le code : disabled (sans accord, retiré, ou type non transmis) | pending | sending | sent | failed (abandonné ou refusé).';
COMMENT ON COLUMN feedback.forward_label IS
  'Étiquette de l''inscription sous laquelle une copie a pu être créée ; NULL = aucune copie possible.';
COMMENT ON COLUMN feedback.forward_until IS
  'Abandon de la transmission : réception, ou dernier « Réessayer », + 7 jours.';
