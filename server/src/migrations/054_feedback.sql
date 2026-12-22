-- Signalements dans l'application (retours utilisateurs, sous-chantier A1).
--
-- Un utilisateur connecté (membre ou administrateur) signale un problème,
-- propose une idée ou dit ce qu'il n'arrive pas à faire. L'admin de
-- l'organisation lit et traite ces signalements.
--
-- La table est complète dès cette migration : les colonnes du transfert vers
-- GitHub (`forward_*`, `github_issue_number`) existent déjà, à `disabled`, pour
-- que le transfert n'exige aucune migration de structure.
--
-- - auteur `ON DELETE CASCADE` : supprimer un utilisateur supprime ses
--   signalements (effacement) ;
-- - `status` est piloté par l'admin ; `closed_at` suit `status` (CHECK) ;
-- - `forward_status` est piloté par le code, jamais par l'admin ;
-- - `context` est un objet validé par le serveur (liste fermée de clés).

CREATE TABLE IF NOT EXISTS feedback (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL,
  type VARCHAR(16) NOT NULL,
  message TEXT NOT NULL,
  context JSONB NOT NULL DEFAULT '{}'::jsonb,
  status VARCHAR(16) NOT NULL DEFAULT 'new',
  forward_status VARCHAR(16) NOT NULL DEFAULT 'disabled',
  forward_claimed_at TIMESTAMPTZ,
  forward_attempts INTEGER NOT NULL DEFAULT 0,
  forward_error TEXT,
  github_issue_number INTEGER UNIQUE,
  closed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT feedback_type_check CHECK (type IN ('bug', 'idea', 'question')),
  CONSTRAINT feedback_status_check CHECK (status IN ('new', 'in_progress', 'closed')),
  CONSTRAINT feedback_forward_status_check
    CHECK (forward_status IN ('disabled', 'pending', 'sending', 'sent', 'failed')),
  CONSTRAINT feedback_message_length_check CHECK (char_length(message) BETWEEN 1 AND 5000),
  CONSTRAINT feedback_forward_attempts_check CHECK (forward_attempts >= 0),
  CONSTRAINT feedback_forward_error_length_check CHECK (forward_error IS NULL OR char_length(forward_error) <= 500),
  CONSTRAINT feedback_closed_at_check CHECK ((closed_at IS NULL) = (status <> 'closed')),
  CONSTRAINT feedback_context_object_check CHECK (jsonb_typeof(context) = 'object')
);

ALTER TABLE feedback DROP CONSTRAINT IF EXISTS fk_feedback_user;
ALTER TABLE feedback
  ADD CONSTRAINT fk_feedback_user
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

-- Liste de l'admin, par date décroissante.
CREATE INDEX IF NOT EXISTS idx_feedback_created_at ON feedback(created_at DESC);
-- Quota par utilisateur sur 24 h glissantes, et suppression d'un utilisateur.
CREATE INDEX IF NOT EXISTS idx_feedback_user_created_at ON feedback(user_id, created_at);
-- Reprise du transfert : seules les lignes en attente, en cours ou en échec.
CREATE INDEX IF NOT EXISTS idx_feedback_forward_status
  ON feedback(forward_status) WHERE forward_status IN ('pending', 'sending', 'failed');

-- `updated_at` maintenu par le trigger partagé (fonction créée en 001).
DROP TRIGGER IF EXISTS update_feedback_updated_at ON feedback;
CREATE TRIGGER update_feedback_updated_at
  BEFORE UPDATE ON feedback
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

COMMENT ON TABLE feedback IS
  'Signalements envoyés depuis l''application par un utilisateur connecté : bug, idée ou difficulté d''usage.';
COMMENT ON COLUMN feedback.status IS
  'Traitement par l''admin : new | in_progress | closed. closed_at est renseigné si et seulement si closed.';
COMMENT ON COLUMN feedback.forward_status IS
  'Transfert vers le dépôt de retours, piloté par le code : disabled (non configuré ou type non transmis) | pending | sending | sent | failed.';
COMMENT ON COLUMN feedback.context IS
  'Contexte technique joint automatiquement (version, page sans query string, navigateur, erreurs récentes), validé par le serveur.';
