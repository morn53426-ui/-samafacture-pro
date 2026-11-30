-- v27 : état explicite des avoirs non comptabilisés.
-- Migration additive : les avoirs existants deviennent explicitement
-- non_comptabilise, sans créer ni modifier d'écriture comptable.
ALTER TABLE pro_avoirs
  ADD COLUMN IF NOT EXISTS comptabilisation_statut VARCHAR(24) NOT NULL DEFAULT 'non_comptabilise'
  AFTER statut;