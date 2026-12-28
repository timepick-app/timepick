-- ============================================
-- TimePick - Email Templates : confirmation et annulation de réservation
-- ============================================
-- Created: 2026-12-28
-- Purpose:
--   - reservation_confirmation : événement, date et horaires sur des lignes
--     séparées (bloc figé), comme les autres emails de créneau ;
--   - unregistration_confirmation : parle d'annulation de réservation, le mot
--     employé par l'application (« Annuler », « Mes réservations »).
--
--   body_mjml n'est modifié que s'il est encore égal à default_body_mjml
--   (version d'usine) ; default_body_mjml l'est toujours. Un corps personnalisé
--   porte lui-même son événement et ses horaires : il reste tel quel.
--
-- Idempotente : chaque REPLACE cherche l'ancienne forme exacte.
--
-- Reversibility: aucun script de retour — politique forward-only.
--                Urgence : git revert du SQL + correctif SQL manuel / restauration backup.
-- ============================================

UPDATE email_templates AS t
SET
  body_mjml = CASE WHEN t.body_mjml = t.default_body_mjml THEN n.body ELSE t.body_mjml END,
  default_body_mjml = n.body
FROM (
  SELECT template_key, REPLACE(REPLACE(default_body_mjml,
    $t$votre réservation pour {{event_name}} est confirmée. Créneau : {{slot_date}} {{slot_time}}.</mj-text>
    <!-- INTRO:END -->$t$,
    $t$votre réservation est confirmée :</mj-text>
    <!-- INTRO:END -->
    <mj-text padding-bottom="4px"><strong>Événement :</strong> {{event_name}}</mj-text>
    <mj-text padding-bottom="4px"><strong>Date :</strong> {{slot_date}}</mj-text>
    <mj-text padding-bottom="8px"><strong>Horaires :</strong> {{slot_time}}</mj-text>$t$),
    $t$nous vous confirmons votre désinscription du créneau de participation suivant :$t$,
    $t$nous vous confirmons l'annulation de votre réservation :$t$) AS body
  FROM email_templates
  WHERE template_key IN ('reservation_confirmation', 'unregistration_confirmation')
) AS n
WHERE t.template_key = n.template_key;

-- ============================================
-- End of Migration 060
-- ============================================
