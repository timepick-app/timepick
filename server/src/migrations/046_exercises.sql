-- Heures & présences — exercices (story 27.1, AD-2 / AD-4).
--
-- Un exercice est une période nommée (année scolaire, trimestre…) servant de
-- FILTRE DE LECTURE aux heures réalisées : aucune table ne le référence, il ne
-- possède rien. Le supprimer ne touche donc à aucune réservation ni absence.
-- Les exercices peuvent se chevaucher (un annuel et un trimestre).
--
-- Bornes en DATE (jour civil, sans fuseau) : l'appartenance d'un créneau est
-- calculée côté serveur en heure de l'organisation, jamais stockée.
-- Un exercice d'un seul jour (starts_on = ends_on) est valide.
CREATE TABLE IF NOT EXISTS exercises (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL CHECK (btrim(name) <> ''),
  starts_on DATE NOT NULL,
  ends_on DATE NOT NULL,
  is_reference BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT exercises_dates_check CHECK (ends_on >= starts_on),
  -- Au plus UN exercice de référence. Équivalent d'un index unique partiel
  -- `WHERE is_reference`, mais DEFERRABLE : la désignation se fait en une seule
  -- instruction `UPDATE exercises SET is_reference = (id = $1)`, qui bascule
  -- l'ancienne référence à false et la nouvelle à true. Un index unique non
  -- différable est vérifié LIGNE PAR LIGNE dans PostgreSQL : si la nouvelle
  -- référence est rencontrée avant l'ancienne, l'instruction échoue sur un
  -- doublon transitoire (vérifié empiriquement). Différable « INITIALLY
  -- IMMEDIATE » = vérifié en fin d'instruction, ce qui reste strict.
  CONSTRAINT exercises_single_reference
    EXCLUDE USING btree (is_reference WITH =) WHERE (is_reference)
    DEFERRABLE INITIALLY IMMEDIATE
);

-- `updated_at` maintenu par le trigger partagé (fonction créée en 001), comme
-- events/slots/invitations : aucune instruction n'a à s'en souvenir, y compris
-- la bascule de référence qui réécrit plusieurs lignes.
DROP TRIGGER IF EXISTS update_exercises_updated_at ON exercises;
CREATE TRIGGER update_exercises_updated_at
  BEFORE UPDATE ON exercises
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

COMMENT ON TABLE exercises IS
  'Périodes nommées (heures & présences). Filtre de lecture des heures réalisées ; aucune clé étrangère.';
COMMENT ON COLUMN exercises.is_reference IS
  'Exercice affiché par défaut (tableau admin, Mon agenda). Au plus un ; zéro possible.';
