-- Email `hour_entry_rejected` : un administrateur a refusé une heure déclarée.
-- Le membre y lit la date, les horaires, le type et le motif, puis la corrige
-- ou la supprime dans « Mes heures ».
--
-- Mêmes règles que 066 : DDL (contrainte) puis semis ; objet non semé (NULL =
-- objet d'usine, `factorySubjectTemplate`). Corps dupliqué, octet pour octet
-- hors zones INTRO/SIG, dans SYSTEM_TEMPLATE_SKELETONS (serveur) et, pour le
-- bloc figé, dans SYSTEM_FIXED_MIDDLE (client). Pas d'événement : une heure
-- déclarée peut n'en avoir aucun.
--
-- Idempotente. Forward-only.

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
            'attendance_restored',
            'attendance_recorded',
            'hour_entry_rejected'
        ));

COMMENT ON COLUMN email_templates.template_key IS 'Discriminator: invitation | magic_link_login | reservation_confirmation | cancellation_confirmation | account_created | slot_modification | role_promoted | role_demoted | unregistration_confirmation | attendance_absent | attendance_restored | attendance_recorded | hour_entry_rejected. CHECK constraint guards against typos — extending requires a new migration that ALTERs the constraint.';

INSERT INTO email_templates (template_key, body_mjml, default_body_mjml)
SELECT template_key, body, body
FROM (VALUES
    (
        'hour_entry_rejected',
        $mjml$<mj-section padding="20px">
  <mj-column>
    <!-- INTRO:START -->
    <mj-text padding-bottom="8px">Bonjour {{user_first_name}},<br/><br/>l'équipe d'organisation a refusé votre déclaration d'heures ci-dessous : elle ne compte pas dans vos heures réalisées.<br/><br/>Corrigez-la ou supprimez-la dans « Mes heures ».</mj-text>
    <!-- INTRO:END -->
    <mj-text padding-bottom="4px"><strong>Date :</strong> {{slot_date}}</mj-text>
    <mj-text padding-bottom="4px"><strong>Horaires :</strong> {{slot_time}}</mj-text>
    <mj-text padding-bottom="4px"><strong>Durée :</strong> {{slot_duration}}</mj-text>
    <mj-text padding-bottom="8px">{{hour_type_name}}</mj-text>
    <mj-text padding-bottom="8px">{{rejection_reason}}</mj-text>
    <mj-button href="{{member_space_url}}/heures" font-weight="bold" padding="20px 0">Mes heures</mj-button>
    <mj-text align="center" padding-top="0" padding-bottom="16px"><a href="{{member_space_url}}" style="display:inline-block;padding:6px 0;color:#333333;text-decoration:underline">Mon espace</a></mj-text>
    <!-- SIG:START -->
    <mj-text color="#999999" font-size="13px" padding-top="0">Cordialement, L'équipe d'organisation</mj-text>
    <!-- SIG:END -->
  </mj-column>
</mj-section>$mjml$
    )
) AS t(template_key, body)
ON CONFLICT (template_key) DO NOTHING;
