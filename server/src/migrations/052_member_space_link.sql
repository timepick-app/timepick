-- ============================================
-- TimePick - Email Templates : lien « Mon espace » dans les e-mails membres
-- ============================================
-- Created: 2026-12-06
-- Purpose: story 29.10, AD-10 de l'Epic 29 (FR104). Tout e-mail adressé à un
--          membre mène à son espace (`{{member_space_url}}` = `${APP_URL}/me`,
--          variable posée par renderEmailWithBrand pour tout rendu).
--
--   Forme, identique partout : un lien texte centré « Mon espace » sous le
--   bouton propre de l'e-mail. Quand ce bouton mène déjà à l'espace
--   (« Accéder à mon espace » vers /login nu : role_demoted, attendance_absent,
--   attendance_restored), il est redirigé vers {{member_space_url}} au lieu
--   d'être doublé. account_created garde son bouton {{login_url}} (contexte
--   administrateur pour un nouvel admin) et reçoit le lien.
--
--   Exclus : magic_link_login (déjà un lien vers l'espace) et role_promoted
--   (adressé à un nouvel administrateur) — non touchés.
--
--   Règle « pied sans lien » (effectiveFooter, render-email.service.ts) : le
--   pied « Ce lien est personnel… » s'affiche dès que le corps contient un
--   href. Les neuf modèles concernés portaient déjà un bouton : leur pied
--   était déjà affiché, ce lien n'en change pas l'affichage.
--
--   Lignes personnalisées :
--     - modèles système : le bouton vit dans la partie FIGÉE, que l'admin ne
--       peut pas modifier (seules l'accroche et la signature le sont) ; le
--       serveur la recompose depuis SYSTEM_TEMPLATE_SKELETONS à chaque
--       enregistrement et l'éditeur l'affiche depuis SYSTEM_FIXED_MIDDLE. Le
--       REPLACE porte donc sur toutes les lignes, body_mjml ET
--       default_body_mjml (patron de la migration 034) : accroche, signature
--       et objet personnalisés restent intacts, et l'e-mail envoyé reste
--       identique à ce que l'éditeur montre ;
--     - invitation et slot_modification : corps libre (resp. non éditable).
--       body_mjml n'est modifié que s'il est encore égal, octet pour octet, à
--       default_body_mjml (version d'usine) ; default_body_mjml l'est toujours.
--       Les surcharges par événement (events.invitation_mjml) ne sont jamais
--       touchées. L'objet (colonnes subject, subject_admin) est indépendant :
--       un objet seul personnalisé n'empêche pas la mise à jour du corps.
--
-- SSOT — les blocs figés sont mis à jour en synchro dans
--        SYSTEM_TEMPLATE_SKELETONS (`email-templates.service.ts`) et
--        SYSTEM_FIXED_MIDDLE (`client/.../systemCanvas.ts`).
--
-- Idempotente : chaque UPDATE ignore une ligne qui porte déjà
-- {{member_space_url}} (rejeu sans doublon, y compris par la restauration des
-- tests qui re-sème une partie des lignes depuis les migrations d'origine).
--
-- Reversibility: aucun script de retour — politique forward-only.
--                Urgence : git revert du SQL + correctif SQL manuel / restauration backup.
-- ============================================

-- (1) Lien ajouté sous le bouton des modèles système dont le bouton mène ailleurs.
UPDATE email_templates
SET
  body_mjml = REPLACE(body_mjml, '>Gérer ma réservation</mj-button>', $l$>Gérer ma réservation</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$),
  default_body_mjml = REPLACE(default_body_mjml, '>Gérer ma réservation</mj-button>', $l$>Gérer ma réservation</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$)
WHERE template_key = 'reservation_confirmation'
  AND position('member_space_url' in default_body_mjml) = 0;

UPDATE email_templates
SET
  body_mjml = REPLACE(body_mjml, '>Accéder à mon espace</mj-button>', $l$>Accéder à mon espace</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$),
  default_body_mjml = REPLACE(default_body_mjml, '>Accéder à mon espace</mj-button>', $l$>Accéder à mon espace</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$)
WHERE template_key = 'account_created'
  AND position('member_space_url' in default_body_mjml) = 0;

UPDATE email_templates
SET
  body_mjml = REPLACE(body_mjml, '>Choisir un nouveau créneau</mj-button>', $l$>Choisir un nouveau créneau</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$),
  default_body_mjml = REPLACE(default_body_mjml, '>Choisir un nouveau créneau</mj-button>', $l$>Choisir un nouveau créneau</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$)
WHERE template_key = 'cancellation_confirmation'
  AND position('member_space_url' in default_body_mjml) = 0;

UPDATE email_templates
SET
  body_mjml = REPLACE(body_mjml, '>Voir les créneaux disponibles</mj-button>', $l$>Voir les créneaux disponibles</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$),
  default_body_mjml = REPLACE(default_body_mjml, '>Voir les créneaux disponibles</mj-button>', $l$>Voir les créneaux disponibles</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$)
WHERE template_key = 'unregistration_confirmation'
  AND position('member_space_url' in default_body_mjml) = 0;

-- (2) Bouton « Accéder à mon espace » redirigé vers l'espace membre.
UPDATE email_templates
SET
  body_mjml = REPLACE(body_mjml, '<mj-button href="{{login_url}}"', '<mj-button href="{{member_space_url}}"'),
  default_body_mjml = REPLACE(default_body_mjml, '<mj-button href="{{login_url}}"', '<mj-button href="{{member_space_url}}"')
WHERE template_key IN ('role_demoted', 'attendance_absent', 'attendance_restored');

-- (3) Invitation : corps libre, mis à jour seulement s'il est encore d'usine.
UPDATE email_templates
SET body_mjml = REPLACE(body_mjml, '>Réserver mon créneau</mj-button>', '>Réserver mon créneau</mj-button><mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>')
WHERE template_key = 'invitation'
  AND body_mjml = default_body_mjml
  AND position('member_space_url' in body_mjml) = 0;

UPDATE email_templates
SET default_body_mjml = REPLACE(default_body_mjml, '>Réserver mon créneau</mj-button>', '>Réserver mon créneau</mj-button><mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>')
WHERE template_key = 'invitation'
  AND position('member_space_url' in default_body_mjml) = 0;

-- (4) Modification de créneau : non éditable, même règle par prudence.
UPDATE email_templates
SET body_mjml = REPLACE(body_mjml, '>Gérer ma réservation</mj-button>', $l$>Gérer ma réservation</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$)
WHERE template_key = 'slot_modification'
  AND body_mjml = default_body_mjml
  AND position('member_space_url' in body_mjml) = 0;

UPDATE email_templates
SET default_body_mjml = REPLACE(default_body_mjml, '>Gérer ma réservation</mj-button>', $l$>Gérer ma réservation</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a></mj-text>$l$)
WHERE template_key = 'slot_modification'
  AND position('member_space_url' in default_body_mjml) = 0;

-- ============================================
-- End of Migration 052
-- ============================================
