-- ============================================
-- TimePick - Email Templates : « e-mail » au lieu de « email »
-- ============================================
-- Created: 2027-01-01
-- Purpose: même orthographe que l'interface dans les modèles d'usine.
--
--   body_mjml n'est modifié que s'il est encore égal à default_body_mjml
--   (version d'usine) ; default_body_mjml l'est toujours. Les surcharges par
--   événement (events.invitation_mjml) ne sont jamais touchées.
--
-- Idempotente : chaque REPLACE cherche l'ancienne forme exacte.
--
-- Reversibility: aucun script de retour — politique forward-only.
-- ============================================

UPDATE email_templates AS t
SET
  body_mjml = CASE WHEN t.body_mjml = t.default_body_mjml THEN n.body ELSE t.body_mjml END,
  default_body_mjml = n.body
FROM (
  SELECT template_key, REPLACE(REPLACE(REPLACE(default_body_mjml,
    'adresse email', 'adresse e-mail'),
    'un second email', 'un second e-mail'),
    'par email', 'par e-mail') AS body
  FROM email_templates
) AS n
WHERE t.template_key = n.template_key
  AND t.default_body_mjml <> n.body;
