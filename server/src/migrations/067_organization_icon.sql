-- Icône de l'organisation : onglet du navigateur et raccourci sur téléphone.
--
-- Au plus une ligne. Aucune ligne = icône TimePick livrée avec l'application ;
-- la rétablir revient à supprimer la ligne.
--
-- Images en base et non dans le stockage de fichiers : elles survivent à un
-- redéploiement sans volume persistant ni S3, et la sauvegarde de la base les
-- couvre. `version` change à chaque écriture (adresses et cache).
--
-- Idempotente. Forward-only.

CREATE TABLE IF NOT EXISTS organization_icon (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  version UUID NOT NULL DEFAULT gen_random_uuid(),
  png_48 BYTEA NOT NULL,
  png_96 BYTEA NOT NULL,
  png_180 BYTEA NOT NULL,
  png_192 BYTEA NOT NULL,
  png_512 BYTEA NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE organization_icon IS
  'Icône de l''organisation, au plus une ligne. Aucune ligne = icône TimePick.';
