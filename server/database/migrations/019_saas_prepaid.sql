-- Migration 019 : abonnements prépayés. Additive : une table nouvelle, aucune donnée modifiée.
-- Les colonnes ajoutées à abonnement_paiements sont créées par config/db.js.
CREATE TABLE IF NOT EXISTS saas_notifications (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  scope VARCHAR(16) NOT NULL,
  kind VARCHAR(16) NOT NULL,
  period_end DATE NOT NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_saas_notification (user_id, scope, kind, period_end),
  CONSTRAINT fk_saas_notification_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
