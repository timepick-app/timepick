-- Le nom d'expéditeur des e-mails suit le nom de l'organisation quand il est vide.
--
-- « TimePick » était la valeur par défaut écrite par la migration 004 et par le
-- provisionnement : elle masquerait le nom de l'organisation. Une valeur saisie
-- par l'administrateur est conservée.
--
-- Idempotente. Forward-only.

UPDATE app_config
SET value = '', updated_at = NOW()
WHERE key = 'smtp_from_name' AND value = 'TimePick';
