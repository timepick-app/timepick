-- Les retours transmis ne vont plus sur GitHub : la colonne porte le numéro
-- donné par la boîte aux lettres.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns
              WHERE table_schema = current_schema() AND table_name = 'feedback' AND column_name = 'github_issue_number') THEN
    ALTER TABLE feedback RENAME COLUMN github_issue_number TO forward_number;
  END IF;
END $$;
