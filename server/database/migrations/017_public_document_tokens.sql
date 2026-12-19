-- Jetons de consultation publique complète des factures/devis.
-- Séparation stricte d'avec le code QR de vérification minimale :
--  - un seul hash SHA-256 est conservé, jamais le jeton en clair ;
--  - expiration et révocation possibles sans suppression de ligne ;
--  - suppression en cascade uniquement avec la facture ou l'utilisateur propriétaire.
CREATE TABLE IF NOT EXISTS facture_public_tokens (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  facture_id INT UNSIGNED NOT NULL,
  user_id INT UNSIGNED NOT NULL,
  purpose VARCHAR(16) NOT NULL DEFAULT 'consult',
  token_hash CHAR(64) NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NULL,
  revoked_at DATETIME NULL,
  UNIQUE KEY uk_facture_public_tokens_hash (token_hash),
  KEY idx_facture_public_tokens_lookup (facture_id, purpose, revoked_at, expires_at),
  KEY idx_facture_public_tokens_user (user_id),
  CONSTRAINT fk_facture_public_tokens_facture
    FOREIGN KEY (facture_id) REFERENCES factures(id) ON DELETE CASCADE,
  CONSTRAINT fk_facture_public_tokens_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
