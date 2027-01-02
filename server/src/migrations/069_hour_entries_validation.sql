-- Validation des heures déclarées par un administrateur.
--
-- 1. `hour_entries` : statut (`pending`, `validated`, `rejected`), dernière
--    décision (`reviewed_by`, `reviewed_at`), motif de refus et numéro de
--    révision. Les lignes existantes sont validées ; ensuite le serveur fixe
--    toujours le statut (aucun défaut en base).
--    - date sans auteur : le compte de l'administrateur a été supprimé ;
--    - ni date ni auteur : en attente, ou validée d'office ;
--    - motif conservé quand le membre corrige une heure refusée.
--
-- 2. `revision` augmente à toute modification de la ligne, par déclencheur :
--    une décision ou une correction porte sur la révision affichée, jamais sur
--    une version que son auteur n'a pas vue.
--
-- 3. Vue `hour_lines` : créneaux comptables et heures déclarées de TOUT statut,
--    pour les listes et les totaux en attente. `accountable_hours` devient
--    `hour_lines` limitée aux heures validées, mêmes colonnes : elle reste la
--    seule source des sommes d'heures, et la durée n'est écrite qu'une fois.
--
--    Une migration future changeant une colonne lue par ces vues doit
--    supprimer `accountable_hours`, puis `hour_lines`, puis
--    `accountable_bookings`, et les recréer dans l'ordre inverse.
--
-- 4. Réglage `hour_entries_validation`, activé par défaut.

ALTER TABLE hour_entries
  ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'validated',
  ADD COLUMN IF NOT EXISTS reviewed_by UUID NULL,
  ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ NULL,
  ADD COLUMN IF NOT EXISTS rejection_reason TEXT NULL,
  ADD COLUMN IF NOT EXISTS revision INTEGER NOT NULL DEFAULT 1;
ALTER TABLE hour_entries ALTER COLUMN status DROP DEFAULT;

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS hour_entries_status;
ALTER TABLE hour_entries
  ADD CONSTRAINT hour_entries_status CHECK (status IN ('pending', 'validated', 'rejected'));

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS hour_entries_rejection_reason_length;
ALTER TABLE hour_entries
  ADD CONSTRAINT hour_entries_rejection_reason_length
  CHECK (rejection_reason IS NULL OR length(rejection_reason) <= 500);

-- `IS NOT NULL` explicite : un CHECK évalué à NULL est accepté par PostgreSQL.
ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS hour_entries_rejection_complete;
ALTER TABLE hour_entries
  ADD CONSTRAINT hour_entries_rejection_complete
  CHECK (
    status <> 'rejected'
    OR (rejection_reason IS NOT NULL AND btrim(rejection_reason) <> '' AND reviewed_at IS NOT NULL)
  );

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS fk_hour_entries_reviewed_by;
ALTER TABLE hour_entries
  ADD CONSTRAINT fk_hour_entries_reviewed_by
  FOREIGN KEY (reviewed_by) REFERENCES users(id) ON DELETE SET NULL;

-- File « À valider » et compteur, tous exercices.
CREATE INDEX IF NOT EXISTS idx_hour_entries_pending
  ON hour_entries(start_time) WHERE status = 'pending';
-- Clé `ON DELETE SET NULL` : supprimer un utilisateur fait chercher les heures qu'il a traitées.
CREATE INDEX IF NOT EXISTS idx_hour_entries_reviewed_by
  ON hour_entries(reviewed_by) WHERE reviewed_by IS NOT NULL;

CREATE OR REPLACE FUNCTION bump_hour_entry_revision() RETURNS TRIGGER AS $$
BEGIN
  NEW.revision := OLD.revision + 1;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS bump_hour_entries_revision ON hour_entries;
CREATE TRIGGER bump_hour_entries_revision
  BEFORE UPDATE ON hour_entries
  FOR EACH ROW
  EXECUTE FUNCTION bump_hour_entry_revision();

COMMENT ON COLUMN hour_entries.status IS
  'pending (à valider), validated (compte dans les totaux) ou rejected.';
COMMENT ON COLUMN hour_entries.reviewed_by IS
  'Administrateur de la dernière décision. NULL alors que reviewed_at est renseigné = compte supprimé.';
COMMENT ON COLUMN hour_entries.reviewed_at IS
  'Date de la dernière décision. NULL = en attente, ou validée d''office.';
COMMENT ON COLUMN hour_entries.rejection_reason IS
  'Motif du dernier refus ; gardé quand le membre corrige l''heure, effacé à la validation.';
COMMENT ON COLUMN hour_entries.revision IS
  'Augmente à chaque modification de la ligne (déclencheur).';

CREATE OR REPLACE VIEW hour_lines AS
SELECT
  'booking'::text AS source,
  ab.booking_id AS source_id,
  ab.user_id,
  ab.hour_type_id,
  ab.event_id,
  ab.event_name,
  ab.start_time,
  ab.end_time,
  ab.duration_minutes,
  ab.is_absent,
  ab.slot_id,
  'validated'::text AS status
FROM accountable_bookings ab
UNION ALL
SELECT
  'entry'::text AS source,
  he.id AS source_id,
  he.user_id,
  he.hour_type_id,
  he.event_id,
  e.name AS event_name,
  he.start_time,
  he.end_time,
  ROUND(EXTRACT(EPOCH FROM (he.end_time - he.start_time))::numeric / 60)::integer AS duration_minutes,
  false AS is_absent,
  NULL::uuid AS slot_id,
  he.status
FROM hour_entries he
LEFT JOIN events e ON e.id = he.event_id;

COMMENT ON VIEW hour_lines IS
  'Lignes d''heures de tout statut : réservations comptables (source = booking, toujours validated) et heures déclarées (source = entry). Listes et totaux en attente ; les sommes d''heures lisent accountable_hours.';

CREATE OR REPLACE VIEW accountable_hours AS
SELECT
  source,
  source_id,
  user_id,
  hour_type_id,
  event_id,
  event_name,
  start_time,
  end_time,
  duration_minutes,
  is_absent,
  slot_id
FROM hour_lines
WHERE status = 'validated';

COMMENT ON VIEW accountable_hours IS
  'Heures comptables : hour_lines limitée aux heures validées (réservations comptables et heures déclarées validées, sans filtre de publication). Seule source des sommes d''heures.';

INSERT INTO app_config (key, value) VALUES ('hour_entries_validation', 'true')
  ON CONFLICT (key) DO NOTHING;
