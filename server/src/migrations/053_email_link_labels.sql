-- ============================================
-- TimePick - Email Templates : libellés des liens et style « Mon espace »
-- ============================================
-- Created: 2026-12-12
-- Purpose: correctifs du smoke run de l'Epic 29 (constats 39 et 42, décision D6).
--
--   Un libellé, une seule destination :
--     - {{magic_link}} (lien magique, connexion directe) : « Me connecter »
--       (magic_link_login) ;
--     - {{member_space_url}} (/me) : « Mon espace », bouton quand il est
--       l'action principale (role_demoted, attendance_absent,
--       attendance_restored), lien texte ailleurs ;
--     - {{login_url}} (page de connexion) : « Ouvrir la page de connexion »
--       (account_created, role_promoted).
--   « Accéder à mon espace » menait à trois destinations différentes : il
--   disparaît.
--
--   Le lien texte « Mon espace » prend la couleur d'encre du corps (#333333,
--   12,6:1 sur blanc) et un soulignement explicite, au lieu du bleu par défaut
--   du client de messagerie.
--
--   Lignes personnalisées (même règle que la migration 052) :
--     - modèles système : boutons et lien vivent dans la partie FIGÉE, que
--       l'admin ne peut pas modifier ; le serveur la recompose depuis
--       SYSTEM_TEMPLATE_SKELETONS à chaque enregistrement. Le REPLACE porte
--       donc sur toutes les lignes, body_mjml ET default_body_mjml : accroche,
--       signature et objet personnalisés restent intacts ;
--     - invitation et slot_modification : body_mjml n'est modifié que s'il est
--       encore égal, octet pour octet, à default_body_mjml (version d'usine) ;
--       default_body_mjml l'est toujours. Les surcharges par événement
--       (events.invitation_mjml) ne sont jamais touchées.
--
-- SSOT — les blocs figés sont mis à jour en synchro dans
--        SYSTEM_TEMPLATE_SKELETONS (`email-templates.service.ts`) et
--        SYSTEM_FIXED_MIDDLE (`client/.../systemCanvas.ts`).
--
-- Idempotente : chaque REPLACE cherche l'ancienne forme exacte, absente après
-- un premier passage.
--
-- Reversibility: aucun script de retour — politique forward-only.
--                Urgence : git revert du SQL + correctif SQL manuel / restauration backup.
-- ============================================

-- (1) Modèles système : boutons renommés selon leur destination, lien « Mon espace » stylé.
UPDATE email_templates
SET
  body_mjml = REPLACE(REPLACE(REPLACE(REPLACE(body_mjml,
    '<mj-button href="{{magic_link}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>',
    '<mj-button href="{{magic_link}}" font-weight="bold" padding="20px 0">Me connecter</mj-button>'),
    '<mj-button href="{{member_space_url}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>',
    '<mj-button href="{{member_space_url}}" font-weight="bold" padding="20px 0">Mon espace</mj-button>'),
    '<mj-button href="{{login_url}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>',
    '<mj-button href="{{login_url}}" font-weight="bold" padding="20px 0">Ouvrir la page de connexion</mj-button>'),
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a>',
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0;color:#333333;text-decoration:underline">Mon espace</a>'),
  default_body_mjml = REPLACE(REPLACE(REPLACE(REPLACE(default_body_mjml,
    '<mj-button href="{{magic_link}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>',
    '<mj-button href="{{magic_link}}" font-weight="bold" padding="20px 0">Me connecter</mj-button>'),
    '<mj-button href="{{member_space_url}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>',
    '<mj-button href="{{member_space_url}}" font-weight="bold" padding="20px 0">Mon espace</mj-button>'),
    '<mj-button href="{{login_url}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>',
    '<mj-button href="{{login_url}}" font-weight="bold" padding="20px 0">Ouvrir la page de connexion</mj-button>'),
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a>',
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0;color:#333333;text-decoration:underline">Mon espace</a>')
WHERE template_key NOT IN ('invitation', 'slot_modification');

-- (2) Invitation et modification de créneau : corps mis à jour seulement s'il est encore d'usine.
UPDATE email_templates
SET body_mjml = REPLACE(body_mjml,
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a>',
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0;color:#333333;text-decoration:underline">Mon espace</a>')
WHERE template_key IN ('invitation', 'slot_modification')
  AND body_mjml = default_body_mjml;

UPDATE email_templates
SET default_body_mjml = REPLACE(default_body_mjml,
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0">Mon espace</a>',
    '<a href="{{member_space_url}}" style="display:inline-block;padding:6px 0;color:#333333;text-decoration:underline">Mon espace</a>')
WHERE template_key IN ('invitation', 'slot_modification');

-- ============================================
-- End of Migration 053
-- ============================================
