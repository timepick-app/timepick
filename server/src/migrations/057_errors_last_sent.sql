-- Dernière erreur transmise à l'équipe TimePick sous chaque inscription : elle
-- garde les erreurs 30 jours, et la page Confidentialité l'annonce jusque-là,
-- quelle que soit la raison de l'arrêt (retrait, suspension, suivi propre).
ALTER TABLE mailbox_registrations ADD COLUMN IF NOT EXISTS errors_last_sent_at TIMESTAMPTZ;
