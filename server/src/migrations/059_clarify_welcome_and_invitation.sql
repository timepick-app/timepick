-- ============================================
-- TimePick - Email Templates : bienvenue et invitation plus claires
-- ============================================
-- Created: 2026-12-27
-- Purpose:
--   - account_created : dit à quoi sert le compte et annonce, AVANT le bouton,
--     qu'un second email portera le lien de connexion ;
--   - invitation : précise que le lien fonctionne une seule fois et permet
--     ensuite d'en recevoir un nouveau.
--
--   body_mjml n'est modifié que s'il est encore égal à default_body_mjml
--   (version d'usine) ; default_body_mjml l'est toujours. Les surcharges par
--   événement (events.invitation_mjml) ne sont jamais touchées.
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
  SELECT template_key, REPLACE(REPLACE(REPLACE(default_body_mjml,
    $t$votre compte vient d'être créé. Cliquez sur le bouton ci-dessous pour vous connecter à votre espace.$t$,
    $t$votre compte vient d'être créé. Il vous permet de consulter vos événements et de réserver vos créneaux de participation.<br/><br/>Pour vous connecter, ouvrez la page de connexion et saisissez votre adresse email : vous recevrez un second email avec votre lien de connexion.$t$),
    $t$Saisissez votre adresse email pour recevoir un lien de connexion sécurisé. À bientôt !$t$,
    $t$À bientôt !$t$),
    $t$Ce lien expire le {{expiration_date}}.$t$,
    $t$Ce lien fonctionne une seule fois, jusqu'au {{expiration_date}}. Ensuite, il vous permet d'en recevoir un nouveau par email.$t$) AS body
  FROM email_templates
  WHERE template_key IN ('account_created', 'invitation')
) AS n
WHERE t.template_key = n.template_key;

-- ============================================
-- End of Migration 059
-- ============================================
