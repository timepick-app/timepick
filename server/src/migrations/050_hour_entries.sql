-- Heures déclarées (story 29.3a, AD-3 / AD-4 de l'épic « Types d'heures et
-- heures déclarées »).
--
-- 1. Table `hour_entries` : heures déclarées par un membre (ou pour lui par un
--    administrateur), avec ou sans événement rattaché.
--    - membre `ON DELETE CASCADE` : supprimer un membre supprime ses heures ;
--    - événement `ON DELETE SET NULL` : supprimer un événement conserve les
--      heures qui y étaient rattachées, sans rattachement ;
--    - auteurs (`created_by`, `updated_by`) `ON DELETE SET NULL` : supprimer
--      l'auteur garde l'heure et sa date ; `updated_*` = dernier auteur et
--      dernière date, renseignés aussi à l'insertion ;
--    - type `ON DELETE RESTRICT` : un type se supprime avec un remplaçant.
--    Clés vers `users` et `events` posées à part et nommées (patron de 047).
--
-- 2. Vue `accountable_hours` : réservations comptables ∪ heures déclarées.
--    Seule source des SOMMES d'heures. Même expression de durée que
--    `accountable_bookings` ; AUCUN filtre de publication sur la branche
--    `entry` : une heure déclarée compte même si son événement est dépublié.
--    `slot_id` est NULL pour une heure déclarée.
--
--    Une migration future changeant une colonne lue par l'une des deux vues
--    doit `DROP VIEW accountable_hours` puis `accountable_bookings`, et les
--    recréer dans l'ordre inverse.

CREATE TABLE IF NOT EXISTS hour_entries (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL,
  hour_type_id UUID NOT NULL,
  event_id UUID NULL,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  comment TEXT NULL,
  created_by UUID NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT hour_entries_end_after_start CHECK (end_time > start_time),
  CONSTRAINT hour_entries_max_24h CHECK (end_time - start_time <= INTERVAL '24 hours'),
  CONSTRAINT hour_entries_comment_length CHECK (comment IS NULL OR length(comment) <= 500)
);

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS fk_hour_entries_user;
ALTER TABLE hour_entries
  ADD CONSTRAINT fk_hour_entries_user
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS fk_hour_entries_hour_type;
ALTER TABLE hour_entries
  ADD CONSTRAINT fk_hour_entries_hour_type
  FOREIGN KEY (hour_type_id) REFERENCES hour_types(id) ON DELETE RESTRICT;

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS fk_hour_entries_event;
ALTER TABLE hour_entries
  ADD CONSTRAINT fk_hour_entries_event
  FOREIGN KEY (event_id) REFERENCES events(id) ON DELETE SET NULL;

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS fk_hour_entries_created_by;
ALTER TABLE hour_entries
  ADD CONSTRAINT fk_hour_entries_created_by
  FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;

ALTER TABLE hour_entries DROP CONSTRAINT IF EXISTS fk_hour_entries_updated_by;
ALTER TABLE hour_entries
  ADD CONSTRAINT fk_hour_entries_updated_by
  FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_hour_entries_user_start ON hour_entries(user_id, start_time);
-- Bornes d'exercice du tableau.
CREATE INDEX IF NOT EXISTS idx_hour_entries_start_time ON hour_entries(start_time);
CREATE INDEX IF NOT EXISTS idx_hour_entries_event_id
  ON hour_entries(event_id) WHERE event_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hour_entries_hour_type_id ON hour_entries(hour_type_id);
-- Clés `ON DELETE SET NULL` : supprimer un utilisateur fait chercher les heures dont il est l'auteur.
CREATE INDEX IF NOT EXISTS idx_hour_entries_created_by
  ON hour_entries(created_by) WHERE created_by IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_hour_entries_updated_by
  ON hour_entries(updated_by) WHERE updated_by IS NOT NULL;

COMMENT ON TABLE hour_entries IS
  'Heures déclarées : par le membre ou par un administrateur pour lui ; événement facultatif.';
COMMENT ON COLUMN hour_entries.event_id IS
  'Événement rattaché ; NULL = aucun, ou événement supprimé depuis.';
COMMENT ON COLUMN hour_entries.updated_by IS
  'Auteur de la dernière écriture (insertion comprise). NULL = compte de l''auteur supprimé.';

CREATE OR REPLACE VIEW accountable_hours AS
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
  ab.slot_id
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
  NULL::uuid AS slot_id
FROM hour_entries he
LEFT JOIN events e ON e.id = he.event_id;

COMMENT ON VIEW accountable_hours IS
  'Heures comptables : réservations comptables (source = booking) et heures déclarées (source = entry, sans filtre de publication). Seule source des sommes d''heures.';
