-- Groupes de membres : étiquettes posées par l'administrateur pour retrouver et
-- inviter des membres d'un coup. Aucun droit, aucune hiérarchie.
--
-- 1. `member_groups` : nom unique sans tenir compte de la casse ni des espaces
--    de bord. Virgule et point-virgule refusés : ce sont les séparateurs de la
--    colonne `groups` de l'import / export CSV.
-- 2. `member_group_users` : un membre peut avoir plusieurs groupes. Supprimer un
--    groupe ou un membre ne supprime que le rattachement.
-- 3. `member_groups_visible` : les membres voient-ils leurs propres groupes ?
--    Désactivé par défaut, un classement peut être interne.

CREATE TABLE IF NOT EXISTS member_groups (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 60 AND name !~ '[,;]'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_member_groups_name_unique
  ON member_groups (lower(btrim(name)));

DROP TRIGGER IF EXISTS update_member_groups_updated_at ON member_groups;
CREATE TRIGGER update_member_groups_updated_at
  BEFORE UPDATE ON member_groups
  FOR EACH ROW
  EXECUTE FUNCTION update_updated_at_column();

CREATE TABLE IF NOT EXISTS member_group_users (
  group_id UUID NOT NULL REFERENCES member_groups(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (group_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_member_group_users_user_id
  ON member_group_users (user_id);

INSERT INTO app_config (key, value) VALUES ('member_groups_visible', 'false')
  ON CONFLICT (key) DO NOTHING;

COMMENT ON TABLE member_groups IS
  'Groupes de membres : étiquettes de classement, sans droit ni hiérarchie.';
