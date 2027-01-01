-- Inscription d'un membre par un administrateur, depuis le détail d'un créneau.
--
-- 1. Provenance portée par la réservation, sur le modèle de la présence (047) :
--    `admin_booked_at` / `admin_booked_by` sont renseignés ensemble quand un
--    administrateur inscrit un membre. NULL tous les deux : le membre s'est
--    inscrit lui-même, ou la réservation date d'avant cette migration (son
--    origine n'a jamais été enregistrée). Date sans auteur : le compte de
--    l'administrateur a été supprimé depuis (ON DELETE SET NULL).
--
--    Les vues `accountable_bookings` et `accountable_hours` nomment leurs
--    colonnes : elles ne changent pas.
--
-- 2. Email `unregistration_confirmation` : il part aussi quand un administrateur
--    retire l'inscrit. « nous vous confirmons l'annulation » laissait croire que
--    le membre l'avait demandée. Même règle que 060 : body_mjml n'est modifié
--    que s'il est encore égal à default_body_mjml (version d'usine).
--
-- Idempotente. Forward-only.

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS admin_booked_at TIMESTAMPTZ NULL;

ALTER TABLE bookings
  ADD COLUMN IF NOT EXISTS admin_booked_by UUID NULL;

ALTER TABLE bookings DROP CONSTRAINT IF EXISTS fk_bookings_admin_booked_by;
ALTER TABLE bookings
  ADD CONSTRAINT fk_bookings_admin_booked_by
  FOREIGN KEY (admin_booked_by) REFERENCES users(id) ON DELETE SET NULL;

-- Supprimer un utilisateur fait chercher les réservations dont il est l'auteur.
CREATE INDEX IF NOT EXISTS idx_bookings_admin_booked_by
  ON bookings(admin_booked_by)
  WHERE admin_booked_by IS NOT NULL;

COMMENT ON COLUMN bookings.admin_booked_at IS
  'Date de l''inscription par un administrateur. NULL = inscription par le membre, ou origine non enregistrée.';
COMMENT ON COLUMN bookings.admin_booked_by IS
  'Administrateur qui a inscrit le membre. NULL alors que admin_booked_at est renseigné = compte supprimé.';

UPDATE email_templates AS t
SET
  body_mjml = CASE WHEN t.body_mjml = t.default_body_mjml THEN n.body ELSE t.body_mjml END,
  default_body_mjml = n.body
FROM (
  SELECT template_key, REPLACE(default_body_mjml,
    $t$nous vous confirmons l'annulation de votre réservation :$t$,
    $t$votre réservation a été annulée :$t$) AS body
  FROM email_templates
  WHERE template_key = 'unregistration_confirmation'
) AS n
WHERE t.template_key = n.template_key;
