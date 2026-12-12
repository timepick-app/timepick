-- Types d'heures (story 29.1, AD-1 / AD-2 de l'épic « Types d'heures et heures
-- déclarées »).
--
-- 1. Table `hour_types` : catégories nommées par l'administrateur dans
--    lesquelles les heures sont comptées. Toujours AU MOINS un type (garanti par
--    le service, sous verrou de table) et EXACTEMENT un type par défaut.
--    Seed : « Heures », par défaut.
--
-- 2. `events.hour_type_id` obligatoire, `slots.hour_type_id` facultatif
--    (NULL = « comme l'événement »). Clés `ON DELETE RESTRICT` : supprimer un
--    type exige d'abord de réaffecter ce qui le porte, aucun chemin n'y échappe.
--
-- 3. Le défaut est une donnée lue à l'insertion par `default_hour_type_id()`,
--    posée en DEFAULT de `events.hour_type_id` (PostgreSQL admet un appel de
--    fonction en DEFAULT, pas une sous-requête) : toute insertion qui omet la
--    colonne reçoit le type par défaut, sans COALESCE côté application.
--
-- 4. Vue `accountable_bookings` recréée avec le type EFFECTIF d'un créneau,
--    `COALESCE(s.hour_type_id, e.hour_type_id)`, écrit ici et nulle part
--    ailleurs, ajouté en DERNIÈRE colonne (`CREATE OR REPLACE VIEW` n'admet
--    qu'un ajout en fin de liste).

CREATE TABLE IF NOT EXISTS hour_types (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60),
  position INTEGER NOT NULL,
  is_default BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Au plus UN type par défaut, vérifié en fin d'instruction : la désignation
  -- bascule l'ancien et le nouveau défaut dans un seul UPDATE (même mécanisme
  -- que `exercises_single_reference`, migration 046).
  CONSTRAINT hour_types_single_default
    EXCLUDE USING btree (is_default WITH =) WHERE (is_default)
    DEFERRABLE INITIALLY IMMEDIATE
);

-- Nom unique sans tenir compte de la casse ni des espaces de bord.
CREATE UNIQUE INDEX IF NOT EXISTS idx_hour_types_name_unique
  ON hour_types (lower(btrim(name)));

DROP TRIGGER IF EXISTS update_hour_types_updated_at ON hour_types;
CREATE TRIGGER update_hour_types_updated_at
  BEFORE UPDATE ON hour_types
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

INSERT INTO hour_types (name, position, is_default)
SELECT 'Heures', 0, true
WHERE NOT EXISTS (SELECT 1 FROM hour_types);

COMMENT ON TABLE hour_types IS
  'Types d''heures : catégories de comptage. Au moins un, exactement un par défaut.';
COMMENT ON COLUMN hour_types.position IS
  'Ordre d''affichage (ordre de création en v1, aucun réordonnancement exposé).';

CREATE OR REPLACE FUNCTION default_hour_type_id() RETURNS UUID
  LANGUAGE sql STABLE
  AS $$ SELECT id FROM hour_types WHERE is_default $$;

-- events.hour_type_id : rempli avec le défaut AVANT le NOT NULL.
ALTER TABLE events ADD COLUMN IF NOT EXISTS hour_type_id UUID NULL;
UPDATE events SET hour_type_id = default_hour_type_id() WHERE hour_type_id IS NULL;
ALTER TABLE events ALTER COLUMN hour_type_id SET DEFAULT default_hour_type_id();
ALTER TABLE events ALTER COLUMN hour_type_id SET NOT NULL;

ALTER TABLE events DROP CONSTRAINT IF EXISTS fk_events_hour_type;
ALTER TABLE events
  ADD CONSTRAINT fk_events_hour_type
  FOREIGN KEY (hour_type_id) REFERENCES hour_types(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_events_hour_type_id ON events(hour_type_id);

-- slots.hour_type_id : NULL = « comme l'événement ».
ALTER TABLE slots ADD COLUMN IF NOT EXISTS hour_type_id UUID NULL;
ALTER TABLE slots DROP CONSTRAINT IF EXISTS fk_slots_hour_type;
ALTER TABLE slots
  ADD CONSTRAINT fk_slots_hour_type
  FOREIGN KEY (hour_type_id) REFERENCES hour_types(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_slots_hour_type_id
  ON slots(hour_type_id)
  WHERE hour_type_id IS NOT NULL;

COMMENT ON COLUMN events.hour_type_id IS
  'Type d''heures de l''événement. DEFAULT default_hour_type_id().';
COMMENT ON COLUMN slots.hour_type_id IS
  'Type d''heures propre au créneau ; NULL = comme l''événement.';

CREATE OR REPLACE VIEW accountable_bookings AS
SELECT
  b.id AS booking_id,
  b.user_id,
  b.slot_id,
  s.event_id,
  e.name AS event_name,
  s.start_time,
  s.end_time,
  ROUND(EXTRACT(EPOCH FROM (s.end_time - s.start_time))::numeric / 60)::integer AS duration_minutes,
  b.is_absent,
  COALESCE(s.hour_type_id, e.hour_type_id) AS hour_type_id
FROM bookings b
JOIN slots s ON s.id = b.slot_id
JOIN events e ON e.id = s.event_id
WHERE s.end_time < NOW()
  AND s.cancelled_at IS NULL
  AND e.is_published = true;

COMMENT ON VIEW accountable_bookings IS
  'Réservations comptables (heures & présences) : créneau terminé, non annulé, événement publié ; absences comprises ; hour_type_id = type effectif du créneau. Seule source des calculs d''heures.';
