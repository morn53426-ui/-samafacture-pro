-- Migration 020 : préférence d'affichage du tampon sur chaque facture.
-- Additive : toutes les factures existantes gardent le comportement historique (visible).
-- L'application applique cette migration de façon idempotente au démarrage.
ALTER TABLE factures
  ADD COLUMN afficher_tampon_statut TINYINT(1) NOT NULL DEFAULT 1 AFTER idempotency_key;
