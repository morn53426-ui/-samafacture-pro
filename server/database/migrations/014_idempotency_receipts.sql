-- Migration 014 : reçus d'idempotence pour les créations rejouées par le mode hors ligne.
-- Une création mise en file d'attente sur l'appareil peut être renvoyée plusieurs fois (réponse perdue,
-- coupure réseau pendant l'envoi). Le reçu permet de rejouer la réponse d'origine sans créer de doublon.
-- Aucune donnée existante n'est modifiée.

CREATE TABLE IF NOT EXISTS idempotency_receipts (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  scope VARCHAR(40) NOT NULL,
  idempotency_key VARCHAR(100) NOT NULL,
  request_hash CHAR(64) NOT NULL,
  statut ENUM('en_cours','terminee') NOT NULL DEFAULT 'en_cours',
  response_status SMALLINT UNSIGNED NULL,
  response_body MEDIUMTEXT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_idempotency_receipt (user_id, scope, idempotency_key),
  KEY idx_idempotency_receipt_created (created_at),
  CONSTRAINT fk_idempotency_receipt_user
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
