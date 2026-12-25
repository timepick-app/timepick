-- Second choix de l'écran « Aider à améliorer TimePick » : les erreurs
-- techniques de l'application (`errors`), à côté des problèmes et idées.

ALTER TABLE sharing_consents DROP CONSTRAINT IF EXISTS sharing_consents_purpose_check;
ALTER TABLE sharing_consents
  ADD CONSTRAINT sharing_consents_purpose_check CHECK (purpose IN ('feedback', 'errors'));
