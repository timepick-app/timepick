-- ============================================
-- TimePick - Email Templates : absence et présence rétablie (heures & présences)
-- ============================================
-- Created: 2026-11-23
-- Purpose: ajoute 'attendance_absent' et 'attendance_restored' comme 10ᵉ et
--          11ᵉ valeurs autorisées de email_templates.template_key, puis sème
--          les deux corps d'usine (body_mjml + default_body_mjml). Story 27.6,
--          AD-6 : un administrateur marque absent un inscrit sur un créneau
--          terminé (attendance.service.setAttendance), ou annule ce marquage ;
--          le membre en est informé par l'un ou l'autre e-mail, envoyé après
--          le COMMIT et seulement quand l'état a réellement changé.
--
--          Patron de la migration 028 : DDL (contrainte) + DML (semis) dans
--          un seul fichier, le semis dépendant de la contrainte élargie.
--
-- Reversibility: aucun script de retour — politique forward-only.
--                Urgence : git revert du SQL + correctif SQL manuel / restauration backup.
--
-- Backfill: aucun. Les 9 lignes existantes restent intactes.
-- ============================================
-- Maintenance notes (READ before editing):
--
--   1. DROP/ADD CONSTRAINT : un CHECK ne se modifie pas en place
--      (cf. 009 § Maintenance notes (3), 028).
--
--   2. SSOT — Les corps ci-dessous sont dupliqués, octet pour octet hors zones
--      INTRO/SIG, dans SYSTEM_TEMPLATE_SKELETONS (`email-templates.service.ts`)
--      et, pour le bloc figé du milieu, dans SYSTEM_FIXED_MIDDLE
--      (`client/src/components/admin/email-editor/systemCanvas.ts`). Toute
--      évolution met à jour les trois endroits.
--
--   3. Forme post-031/033/034 des modèles système : salutation en tête de la
--      zone INTRO (éditable), détails du créneau et bouton dans le bloc figé,
--      aucune mention du nom de l'application.
--
--   4. Variables passées par sendAttendanceEmail (`email-send.service.ts`) :
--      user_first_name, user_last_name, user_full_name, event_name, slot_date,
--      slot_time, login_url. slot_date / slot_time sont formatés par
--      PostgreSQL en heure de l'organisation (AD-8), pas par le process Node.
--
--   5. Aucun objet semé : NULL = objet d'usine, porté par factorySubjectTemplate
--      (migration 044).
-- ============================================

ALTER TABLE email_templates
    DROP CONSTRAINT IF EXISTS email_templates_template_key_check;

ALTER TABLE email_templates
    ADD CONSTRAINT email_templates_template_key_check
        CHECK (template_key IN (
            'invitation',
            'magic_link_login',
            'reservation_confirmation',
            'cancellation_confirmation',
            'account_created',
            'slot_modification',
            'role_promoted',
            'role_demoted',
            'unregistration_confirmation',
            'attendance_absent',
            'attendance_restored'
        ));

COMMENT ON COLUMN email_templates.template_key IS 'Discriminator: invitation | magic_link_login | reservation_confirmation | cancellation_confirmation | account_created | slot_modification | role_promoted | role_demoted | unregistration_confirmation | attendance_absent | attendance_restored. CHECK constraint guards against typos — extending requires a new migration that ALTERs the constraint.';

INSERT INTO email_templates (template_key, body_mjml, default_body_mjml)
SELECT template_key, body, body
FROM (VALUES
    (
        'attendance_absent',
        $mjml$<mj-section padding="20px">
  <mj-column>
    <!-- INTRO:START -->
    <mj-text padding-bottom="8px">Bonjour {{user_first_name}},<br/><br/>une absence a été enregistrée à votre nom pour le créneau de participation ci-dessous : il ne compte donc pas dans vos heures réalisées.<br/><br/>S'il s'agit d'une erreur, signalez-le à l'équipe d'organisation.</mj-text>
    <!-- INTRO:END -->
    <mj-text padding-bottom="4px"><strong>Événement :</strong> {{event_name}}</mj-text>
    <mj-text padding-bottom="4px"><strong>Date :</strong> {{slot_date}}</mj-text>
    <mj-text padding-bottom="8px"><strong>Horaires :</strong> {{slot_time}}</mj-text>
    <mj-button href="{{login_url}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>
    <!-- SIG:START -->
    <mj-text color="#999999" font-size="13px" padding-top="0">Cordialement, L'équipe d'organisation</mj-text>
    <!-- SIG:END -->
  </mj-column>
</mj-section>$mjml$
    ),
    (
        'attendance_restored',
        $mjml$<mj-section padding="20px">
  <mj-column>
    <!-- INTRO:START -->
    <mj-text padding-bottom="8px">Bonjour {{user_first_name}},<br/><br/>l'absence enregistrée à votre nom pour le créneau de participation ci-dessous a été annulée : votre présence est rétablie et ce créneau compte de nouveau dans vos heures réalisées.</mj-text>
    <!-- INTRO:END -->
    <mj-text padding-bottom="4px"><strong>Événement :</strong> {{event_name}}</mj-text>
    <mj-text padding-bottom="4px"><strong>Date :</strong> {{slot_date}}</mj-text>
    <mj-text padding-bottom="8px"><strong>Horaires :</strong> {{slot_time}}</mj-text>
    <mj-button href="{{login_url}}" font-weight="bold" padding="20px 0">Accéder à mon espace</mj-button>
    <!-- SIG:START -->
    <mj-text color="#999999" font-size="13px" padding-top="0">Cordialement, L'équipe d'organisation</mj-text>
    <!-- SIG:END -->
  </mj-column>
</mj-section>$mjml$
    )
) AS t(template_key, body)
ON CONFLICT (template_key) DO NOTHING;

-- ============================================
-- End of Migration 048
-- ============================================
