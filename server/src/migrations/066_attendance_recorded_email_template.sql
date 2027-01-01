-- Email `attendance_recorded` : un administrateur a inscrit le membre sur un
-- créneau déjà terminé. `reservation_confirmation` parlerait d'une réservation
-- à gérer, alors que le créneau est passé et compte déjà dans ses heures.
--
-- Mêmes règles que 048 : DDL (contrainte) puis semis ; objet non semé (NULL =
-- objet d'usine, `factorySubjectTemplate`). Corps dupliqué, octet pour octet
-- hors zones INTRO/SIG, dans SYSTEM_TEMPLATE_SKELETONS (serveur) et, pour le
-- bloc figé, dans SYSTEM_FIXED_MIDDLE (client).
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
            'attendance_recorded'
        ));

COMMENT ON COLUMN email_templates.template_key IS 'Discriminator: invitation | magic_link_login | reservation_confirmation | cancellation_confirmation | account_created | slot_modification | role_promoted | role_demoted | unregistration_confirmation | attendance_absent | attendance_restored | attendance_recorded. CHECK constraint guards against typos — extending requires a new migration that ALTERs the constraint.';

INSERT INTO email_templates (template_key, body_mjml, default_body_mjml)
SELECT template_key, body, body
FROM (VALUES
    (
        'attendance_recorded',
        $mjml$<mj-section padding="20px">
  <mj-column>
    <!-- INTRO:START -->
    <mj-text padding-bottom="8px">Bonjour {{user_first_name}},<br/><br/>l'équipe d'organisation a enregistré votre participation au créneau ci-dessous : il compte dans vos heures réalisées.<br/><br/>S'il s'agit d'une erreur, signalez-le à l'équipe d'organisation.</mj-text>
    <!-- INTRO:END -->
    <mj-text padding-bottom="4px"><strong>Événement :</strong> {{event_name}}</mj-text>
    <mj-text padding-bottom="4px"><strong>Date :</strong> {{slot_date}}</mj-text>
    <mj-text padding-bottom="4px"><strong>Horaires :</strong> {{slot_time}}</mj-text>
    <mj-text padding-bottom="8px"><strong>Heures comptées :</strong> {{slot_duration}}</mj-text>
    <mj-text padding-bottom="8px">{{slot_description}}</mj-text>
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
