-- v26 : fondation additive des avoirs détaillés.
-- Aucun avoir existant n'est modifié et aucune écriture comptable n'est créée.
-- La validation des avoirs conserve son comportement historique jusqu'à activation
-- explicite du posting comptable après validation métier.

CREATE TABLE IF NOT EXISTS pro_avoir_lignes (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  avoir_id INT UNSIGNED NOT NULL,
  facture_ligne_id INT UNSIGNED NULL,
  designation VARCHAR(500) NOT NULL,
  quantite DECIMAL(14,4) NOT NULL,
  prix_unitaire DECIMAL(14,2) NOT NULL,
  remise DECIMAL(14,2) NOT NULL DEFAULT 0,
  taux_tva DECIMAL(5,2) NOT NULL DEFAULT 0,
  montant_ht DECIMAL(14,2) NOT NULL,
  montant_tva DECIMAL(14,2) NOT NULL,
  montant_ttc DECIMAL(14,2) NOT NULL,
  compte_vente_code VARCHAR(12) NULL,
  compte_tva_code VARCHAR(12) NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_pro_avoir_lignes_tenant_avoir (user_id, avoir_id),
  KEY idx_pro_avoir_lignes_invoice_line (user_id, facture_ligne_id),
  CONSTRAINT fk_pro_avoir_lignes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pro_avoir_lignes_avoir FOREIGN KEY (avoir_id) REFERENCES pro_avoirs(id) ON DELETE CASCADE,
  CONSTRAINT fk_pro_avoir_lignes_invoice_line FOREIGN KEY (facture_ligne_id) REFERENCES facture_lignes(id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;