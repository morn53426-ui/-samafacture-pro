-- Migration 017 : détails append-only des affectations et notes de dossier (v28).
-- Ajout uniquement : les événements historiques conservent leurs valeurs et details_json reste NULL.
ALTER TABLE pro_security_case_events ADD COLUMN details_json JSON NULL AFTER to_status;
