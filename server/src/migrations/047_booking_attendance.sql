-- Heures & présences — présence portée par la réservation et vue canonique des
-- réservations comptables (story 27.2, AD-1 / AD-5).
--
-- 1. Colonnes de présence sur `bookings`. Un inscrit est PRÉSENT par défaut :
--    seule l'absence se marque. `attendance_changed_at` / `attendance_changed_by`
--    conservent la date et l'auteur de la DERNIÈRE action (marquage ou
--    rétablissement) ; NULL tant que personne n'a touché à la présence.
--    Supprimer le compte de l'auteur laisse l'action datée, sans auteur
--    (ON DELETE SET NULL, comme `recovery_audit_log.admin_id` en 005) :
--    supprimer un administrateur ne doit effacer ni les réservations qu'il a
--    corrigées, ni la date de la correction.
--
-- 2. Vue `accountable_bookings` : une ligne par réservation COMPTABLE — créneau
--    terminé, non annulé, d'un événement publié. Absences comprises (`is_absent`
--    exposé) : compter les heures, les créneaux réalisés ou les absences, et
--    répondre à « cette réservation est-elle comptable ? », se fait ici et
--    nulle part ailleurs. Écrire ces filtres dans une autre requête pour un
--    calcul d'heures, c'est ouvrir la porte à des totaux différents d'une
--    surface à l'autre.
--
--    `duration_minutes` est l'unité canonique : un entier, arrondi par créneau.
--    Tout total est une SOMME de ces entiers ; l'heure décimale se dérive du
--    total, jamais l'inverse. Calcul en `numeric` (et non en double précision)
--    pour un arrondi déterministe, demi au-dessus.
--
--    « Terminé » se lit `end_time < NOW()`, évalué à chaque lecture de la vue.
--    La désinscription d'un membre est refusée avec le même critère : une
--    réservation comptable ne disparaît pas par la main du membre.
--
--    Première vue du dépôt : une migration future qui change le type ou
--    supprime une colonne qu'elle lit (`bookings`, `slots`, `events`) devra
--    `DROP VIEW accountable_bookings`, puis la recréer.

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS is_absent BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS attendance_changed_at TIMESTAMPTZ NULL;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS attendance_changed_by UUID NULL;

-- Contrainte nommée, posée à part : `ADD COLUMN IF NOT EXISTS … REFERENCES`
-- recréerait une contrainte anonyme à chaque rejeu.
ALTER TABLE bookings DROP CONSTRAINT IF EXISTS fk_bookings_attendance_changed_by;
ALTER TABLE bookings
  ADD CONSTRAINT fk_bookings_attendance_changed_by
  FOREIGN KEY (attendance_changed_by) REFERENCES users(id) ON DELETE SET NULL;

-- Index de la clé étrangère : supprimer un utilisateur fait chercher les
-- réservations dont il est l'auteur de présence (`ON DELETE SET NULL`), comme
-- `recovery_audit_log.admin_id` en 005. Partiel : seules les réservations dont
-- la présence a été modifiée au moins une fois y entrent.
CREATE INDEX IF NOT EXISTS idx_bookings_attendance_changed_by
  ON bookings(attendance_changed_by)
  WHERE attendance_changed_by IS NOT NULL;

COMMENT ON COLUMN bookings.is_absent IS
  'Absence constatée par un administrateur. false = présent (défaut). Exclut la réservation du total d''heures, sans la retirer des réservations comptables.';
COMMENT ON COLUMN bookings.attendance_changed_at IS
  'Date de la dernière action de présence (marquage ou rétablissement). NULL = jamais modifiée.';
COMMENT ON COLUMN bookings.attendance_changed_by IS
  'Auteur de la dernière action de présence. NULL = jamais modifiée, ou compte de l''auteur supprimé.';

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
  b.is_absent
FROM bookings b
JOIN slots s ON s.id = b.slot_id
JOIN events e ON e.id = s.event_id
WHERE s.end_time < NOW()
  AND s.cancelled_at IS NULL
  AND e.is_published = true;

COMMENT ON VIEW accountable_bookings IS
  'Réservations comptables (heures & présences) : créneau terminé, non annulé, événement publié ; absences comprises. Seule source des calculs d''heures.';
