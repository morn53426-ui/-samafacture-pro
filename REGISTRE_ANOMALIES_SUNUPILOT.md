# Registre des anomalies SUNUPILOT

| ID | Gravité | Statut | Constat | Cause | Correction/tests |
|---|---|---|---|---|---|
| PDF-001 | P1 | Corrigé | Premier téléchargement PDF pouvait retourner 502 après timeout | Navigation Puppeteer limitée à 20 s | 45 s ; `facture-pdf.test.js` : 11/11 |
| UI-001 | P2 | Corrigé | Champs Qté/Prix U./TVA coupés sur mobile | Compression de la grille des cartes | CSS + `invoice-line-input-widths.test.js` : 4/4 |
| TRIAL-001 | P1 | Corrigé | Nouveaux essais annoncés/calculés sur 15 jours | Constante, SQL et textes obsolètes | Passage à 7 jours ; `free-trial.test.js` : 6/6 |
| AUDIT-001 | P0 | À vérifier | Couverture exhaustive de toutes les routes tenant | Audit global non terminé | Revue et tests d'accès croisé à poursuivre |
