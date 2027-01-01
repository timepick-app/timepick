-- Email `reservation_confirmation` : dit de quel créneau il s'agit (« Buvette »).
-- Deux créneaux d'un même événement peuvent avoir les mêmes horaires.
--
-- La ligne s'ajoute au bloc figé, sous les horaires, dans la version d'usine et
-- dans un corps dont seules l'accroche ou la signature sont personnalisées. Un
-- corps sans ce bloc figé (personnalisé avant 060) reste tel quel : il le
-- reçoit au prochain enregistrement du modèle.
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
WHERE t.template_key = 'reservation_confirmation';
