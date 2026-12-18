-- Migration 016 : intégrité comptable (numérotation continue, clôture de période, contrepassation).
-- Additive : aucune table, ligne ou écriture existante n'est modifiée ni supprimée.

-- Compteur continu par société, journal et année (numérotation sans trou, alloué dans la transaction de l'écriture).
CREATE TABLE IF NOT EXISTS pro_compta_sequences (
  user_id INT UNSIGNED NOT NULL,
  journal_id INT UNSIGNED NOT NULL,
  annee SMALLINT UNSIGNED NOT NULL,
  dernier BIGINT UNSIGNED NOT NULL DEFAULT 0,
  PRIMARY KEY (user_id, journal_id, annee),
  CONSTRAINT fk_pro_compta_sequences_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pro_compta_sequences_journal FOREIGN KEY (journal_id) REFERENCES pro_compta_journaux(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Date de clôture : plus aucune écriture ne peut être datée jusqu'à cette date incluse. La clôture ne recule jamais.
CREATE TABLE IF NOT EXISTS pro_compta_periodes (
  user_id INT UNSIGNED NOT NULL PRIMARY KEY,
  cloture_jusqu_au DATE NOT NULL,
  acteur_user_id INT UNSIGNED NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  CONSTRAINT fk_pro_compta_periodes_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Lien contrepassation -> écriture d'origine ; une écriture ne peut être contrepassée qu'une seule fois.
CREATE TABLE IF NOT EXISTS pro_compta_contrepassations (
  id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id INT UNSIGNED NOT NULL,
  original_id BIGINT UNSIGNED NOT NULL,
  contrepassation_id BIGINT UNSIGNED NOT NULL,
  motif VARCHAR(255) NOT NULL,
  acteur_user_id INT UNSIGNED NULL,
  created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE KEY uk_pro_compta_contrepassation_original (original_id),
  UNIQUE KEY uk_pro_compta_contrepassation_entry (contrepassation_id),
  KEY idx_pro_compta_contrepassation_user (user_id, created_at),
  CONSTRAINT fk_pro_compta_contrepassation_user FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  CONSTRAINT fk_pro_compta_contrepassation_original FOREIGN KEY (original_id) REFERENCES pro_compta_ecritures(id) ON DELETE CASCADE,
  CONSTRAINT fk_pro_compta_contrepassation_entry FOREIGN KEY (contrepassation_id) REFERENCES pro_compta_ecritures(id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- Écritures et lignes validées : immuables au niveau SQL (les suppressions en cascade d'un compte ne déclenchent pas ces triggers).
CREATE TRIGGER trg_pro_compta_ecritures_block_update
BEFORE UPDATE ON pro_compta_ecritures
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pro_compta_ecritures est immuable : utilisez une contrepassation';

CREATE TRIGGER trg_pro_compta_ecritures_block_delete
BEFORE DELETE ON pro_compta_ecritures
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pro_compta_ecritures est immuable : utilisez une contrepassation';

CREATE TRIGGER trg_pro_compta_lignes_block_update
BEFORE UPDATE ON pro_compta_lignes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pro_compta_lignes est immuable : utilisez une contrepassation';

CREATE TRIGGER trg_pro_compta_lignes_block_delete
BEFORE DELETE ON pro_compta_lignes
FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'pro_compta_lignes est immuable : utilisez une contrepassation';
