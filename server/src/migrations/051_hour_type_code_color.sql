-- Code court et couleur des types d'heures (story 29.4b, AD-12 de l'épic
-- « Types d'heures et heures déclarées »).
--
-- 1. `hour_types.code` : 1 ou 2 caractères après `btrim`, unique sans tenir
--    compte de la casse ni des espaces de bord. Le validateur applicatif est
--    plus strict (lettres et chiffres seulement, stocké élagué).
--
-- 2. `hour_types.color` : une clé de la série catégorielle du Design System
--    (liste unique `HOUR_TYPE_COLORS` de `@timepick/shared`, recopiée dans le
--    CHECK ci-dessous ; un test compare les deux) ou une couleur personnalisée
--    `#rrggbb` en minuscules (le validateur met en minuscules avant écriture).
--
-- 3. Remplissage des types existants, dans l'ordre `position, created_at` :
--    code = premier candidat libre (comparé en minuscules) parmi
--      a) chaque lettre ou chiffre du nom, en majuscule, dans l'ordre
--         (l'initiale, puis la lettre suivante…) ;
--      b) l'initiale suivie de chaque lettre ou chiffre suivant ;
--      c) secours : A–Z, 0–9, puis AA–ZZ (garantit l'unicité) ;
--    couleur = n-ième clé de la série (modulo 8).
--    Même règle que le préremplissage du dialogue (client, lib/hourTypes.ts).
--
-- Rejouable : colonnes et contraintes posées par IF NOT EXISTS / DROP IF
-- EXISTS ; le remplissage ne touche que les lignes sans code.

ALTER TABLE hour_types ADD COLUMN IF NOT EXISTS code TEXT NULL;
ALTER TABLE hour_types ADD COLUMN IF NOT EXISTS color TEXT NULL;

DO $$
DECLARE
  series CONSTANT TEXT[] := ARRAY['blue', 'amber', 'green', 'rose', 'violet', 'teal', 'orange', 'slate'];
  fallback TEXT[];
  t RECORD;
  chars TEXT[];
  candidates TEXT[];
  candidate TEXT;
  chosen TEXT;
  ch TEXT;
  up TEXT;
  i INTEGER;
BEGIN
  SELECT array_agg(c ORDER BY ord) INTO fallback FROM (
    SELECT chr(n) AS c, n AS ord FROM generate_series(65, 90) n
    UNION ALL SELECT chr(n), 100 + n FROM generate_series(48, 57) n
    UNION ALL SELECT chr(a) || chr(b), 1000 + a * 100 + b
      FROM generate_series(65, 90) a, generate_series(65, 90) b
  ) f;

  FOR t IN
    SELECT id, name, ROW_NUMBER() OVER (ORDER BY position, created_at) AS n
      FROM hour_types
     WHERE code IS NULL
     ORDER BY position, created_at
  LOOP
    chars := ARRAY[]::TEXT[];
    FOREACH ch IN ARRAY regexp_split_to_array(btrim(t.name), '') LOOP
      IF ch ~ '^[[:alnum:]]$' THEN
        up := upper(ch);
        chars := chars || CASE WHEN length(up) = 1 THEN up ELSE ch END;
      END IF;
    END LOOP;

    candidates := chars;
    FOR i IN 2 .. coalesce(array_length(chars, 1), 0) LOOP
      candidates := candidates || (chars[1] || chars[i]);
    END LOOP;
    candidates := candidates || fallback;

    chosen := NULL;
    FOREACH candidate IN ARRAY candidates LOOP
      IF NOT EXISTS (SELECT 1 FROM hour_types WHERE lower(btrim(code)) = lower(candidate)) THEN
        chosen := candidate;
        EXIT;
      END IF;
    END LOOP;

    UPDATE hour_types
       SET code = chosen,
           color = coalesce(color, series[((t.n - 1) % 8) + 1])
     WHERE id = t.id;
  END LOOP;
END $$;

ALTER TABLE hour_types ALTER COLUMN code SET NOT NULL;
ALTER TABLE hour_types ALTER COLUMN color SET NOT NULL;

ALTER TABLE hour_types DROP CONSTRAINT IF EXISTS hour_types_code_length;
ALTER TABLE hour_types
  ADD CONSTRAINT hour_types_code_length CHECK (length(btrim(code)) BETWEEN 1 AND 2);

ALTER TABLE hour_types DROP CONSTRAINT IF EXISTS hour_types_color_valid;
ALTER TABLE hour_types
  ADD CONSTRAINT hour_types_color_valid CHECK (
    color IN ('blue', 'amber', 'green', 'rose', 'violet', 'teal', 'orange', 'slate')
    OR color ~ '^#[0-9a-f]{6}$'
  );

CREATE UNIQUE INDEX IF NOT EXISTS idx_hour_types_code_unique
  ON hour_types (lower(btrim(code)));

COMMENT ON COLUMN hour_types.code IS
  'Code court de la pastille : 1 ou 2 caractères, unique sans casse ni espaces de bord.';
COMMENT ON COLUMN hour_types.color IS
  'Clé de la série catégorielle (HOUR_TYPE_COLORS) ou couleur personnalisée #rrggbb.';
