-- Email `unregistration_confirmation` : dit quel créneau n'est plus réservé,
-- comme la confirmation (063) : même ligne sous les horaires, mêmes règles.
--
-- Idempotente (un corps qui a déjà la variable est ignoré). Forward-only.

UPDATE email_templates AS t
SET
  body_mjml = CASE WHEN t.body_mjml LIKE '%{{slot_description}}%' THEN t.body_mjml ELSE REPLACE(t.body_mjml, f.old, f.new) END,
  default_body_mjml = CASE WHEN t.default_body_mjml LIKE '%{{slot_description}}%' THEN t.default_body_mjml ELSE REPLACE(t.default_body_mjml, f.old, f.new) END
FROM (VALUES (
  $t$<mj-text padding-bottom="8px"><strong>Horaires :</strong> {{slot_time}}</mj-text>$t$,
  $t$<mj-text padding-bottom="8px"><strong>Horaires :</strong> {{slot_time}}</mj-text>
    <mj-text padding-bottom="8px">{{slot_description}}</mj-text>$t$
)) AS f(old, new)
WHERE t.template_key = 'unregistration_confirmation';
