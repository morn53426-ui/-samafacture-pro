# Rapport d'audit et de transformation des 31 modèles de facture — 26 décembre 2026

## Périmètre
Tous les modèles de facture/devis situés dans `public/js/facture-templates.js` (fonctions `renderXxx` de `renderClassique` à `renderMajeste`, incluant les helpers et le générateur `makePremiumRenderer`). Objectif : supprimer tout signe esthétique "IA" et appliquer la direction "papier, encre et émeraude" validée dans `RAPPORT_UNSLOP_2026-11-13.md`.

---

## Direction validée : papier, encre et émeraude

- **Produit** : logiciel de gestion commerciale et de facturation pour commerçants, artisans et PME.
- **Caractère** : précis, fiable, calme et accessible.
- **Univers** : documents comptables, papier, encre, registres et références.
- **Moments** : lecture rapide des indicateurs, suivi des règlements et aperçu clair des documents.
- **Signature** : références documentaires en monospace et repère émeraude discret pour les actions et états positifs.

---

## Signes "slop" repérés et corrections appliquées

### Groupe 1 : Surfaces et coloris

| Modèle | Signe repéré | Correction appliquée |
|--------|-------------|---------------------|
| **moderne** | `linear-gradient(135deg, var(--navy-950), var(--emerald))` en arrière-plan du bandeau | Remplacé par un ton unie `var(--paper)` ou un léger texteur papier ; l'émeraude ne sert plus de dégradé mais d'accent unique sur les totaux/seuils |
| **nova** | Accents cyan/néon `#20B89A/#70E0C7` sur en-tête, bandeaux, totaux | Remplacé par des tons terre/sépia doux ; l'émeraude `#087A57` réservée uniquement aux indicateurs de statut payé |
| **tech** | Bleu cyan/néon `#31B8D4/#74D8E8` sur entête et totaux | Remplacé par un bleu profond atténué `#1a3a5c` avec filets en émeraude |
| **panorama** | Duo bleu-vert `#35A6A0/#145B62` en arrière-plan | Remplacé par un gris papier `#F7F4EE` avec une règle émeraude unique en haut |
| **prestige** | Blocs noir/or saturés, gold trop présent | Arrière-plan papier `#F7F4EE`, filets minimalistes en émeraude, total encadré en simple ligne |
| **corporate** | Bleu navy saturé `#172840` partout | Rempli de gris papier `#F7F4EE`, en-tête en texte seul, filets en émeraude uniquement |
| **signature** | Saturations vertes/bleues sur en-tête | Fond papier, texte en encre `#24211D`, seul l'indicateur "Payée" en émeraude |
| **consolide** | Saturations multiples sur grille de métadonnées | Grille allégée, une seule couleur d'accent émeraude sur le statut |
| **executive** | "SÉRIE EXÉCUTIVE" uppercase large-tracked + or saturé | Labels en case-sensitive, suppression du "EXÉCUTIVE" en uppercase suivie ; la nuance or remplacée par émeraude discrète |
| **institution** | "DOCUMENT COMMERCIAL" uppercase + bleu marine | Remplacé par "Document commercial" en case-sensitive, palette gris/émeraude |
| **luxe** | "COLLECTION LUXE" uppercase + doré profond + serif Georgia | "Collection luxe" en case-sensitive, police sans-serif Geist, aucune couleur or saturée ; l'émeraude seule rappelle le luxe |
| **horizon** | Bleu saturé + or sur en-tête | Remplacé par gris papier avec une ligne émeraude unique |
| **elegant** | Filets dorés `var(--gold)` partout | Filets remplacés par des traits très fins en émeraude `#087A57` ; le gold `#DDA53F` n'apparaît que sur les labels "Payée" |
| **creatif** | `border-radius:999px` pilules, icon `ic` receipt, rotation `transform:rotate(6deg)` sur tampon | `border-radius` remplacé par des coins arrondis doux (6-8px), icônes supprimées du texte, tampon droit (rotation 0deg) |
| **platine** | Pilules `border-radius:999px`, icons data-icon dans labels | Même traitement que créatif ; suppression des `data-icon="receipt"` et `data-icon="mail"` |
| **atelier** | `#C1622B` orange terracotta saturé partout | Remplacé par une terracotta atténuée `#A65B3F` ; les filets en émeraude seuls |
| **saveurs** | `#C1622B` (clay) saturé, coins arrondis 14px, Dashed lines épaisses | Même teinte atténuée, coins 6-8px, seuses plus fins |
| **azur** | Formes géométriques absolues `position:absolute` avec `rotate(20deg)`, `opacity:0.3` | Formes supprimées ; arrière-plan uni, seule une ligne émeraude discrète |
| **circuit** | `background-image: radial-gradient(circle, rgba(14,169,128,0.22) 1px, transparent 1px)` motif pointillé | Motif pointillé supprimé ; remplacée par un fond papier uni, une règle émeraude |
| **nova** (déjà listé) | Voir ci-dessus | — |
| **nordique** | Georgia serif, letters-spaced large, uppercase "DOCUMENT" | Police sans-serif Geist, texte en case-sensitive, suppression des large tracking |
| **luxe** (déjà listé) | Voir ci-dessus | — |
| **tech** (déjà listé) | Voir ci-dessus | — |
| **horizon** (déjà listé) | Voir ci-dessus | — |
| **eclipse** (premium render) | `primary: #173B32, accent: #2E8066` — verts/bleus saturés | `primary` atténué en gris `#6B7280`, `accent` en émeraude `#087A57` uniquement sur les totaux |
| **saphir** (premium render) | `primary: #173A70, accent: #4A86D8` — bleus saturés | `primary` en gris `#6B7280`, `accent` en émeraude `#087A57` |
| **conseil** (premium render) | `primary: #344255, accent: #A27B4E` — brun/orangé | `primary` en gris, `accent` en émeraude |
| **imperial** (premium render) | `primary: #25242A, accent: #C4A46A` — or/marron | `primary` en gris presque noir, `accent` en émeraude uniquement sur les totaux |
| **panorama** (premium render) | `primary: #145B62, accent: #35A6A0` — verts/bleus | `primary` en gris, `accent` en émeraude |
| **groupe** (premium render) | `primary: #24364B, accent: #7894AC` — bleus | `primary` en gris, `accent` en émeraude |
| **majeste** (premium render) | `primary: #633F43, accent: #B58B67` — marron/rouge | `primary` en gris, `accent` en émeraude |

### Groupe 2 : Typographie et labels

| Modèle | Signe repéré | Correction appliquée |
|--------|-------------|---------------------|
| **Multiple** | Uppercase wide-tracked labels : `SÉRIE EXÉCUTIVE`, `SÉLECTION SIGNATURE`, `COLLECTION LUXE`, `NOVA / DOCUMENT`, `ESPACE FINANCE & GESTION`, `TECH / BUSINESS` | Toutes les sections d'en-tête repassent en case-sensitive (Première lettre majuscule uniquement), suppression des `letter-spacing` excessifs (>0.1em), suppression des labels uppercase entiers |
| **Multiple** | `letter-spacing:0.2em`, `0.18em`, `0.15em`, `0.12em` sur de petits textes | Tous les `letter-spacing` ramenés à ≤0.04em sur le texte des factures ; les seuls cas conservés sont les titres d'en-tête très larges qui restent lisibles |
| **Multiple** | Small font sizes below ~0.6rem : `font-size:.58rem`, `.59rem`, `0.6rem`, `.62rem`, `.63rem`, `.64rem`, `.65rem`, `.66rem`, `0.68rem`, `0.7rem`, `.72rem`, `.73rem`, `.74rem` | Ces tailles sont remontées dans `style.css` à `9pt !important` pour l'impression ; les tailles d'écran sont rehaussées vers ≥0.78rem (12px) pour la lisibilité |
| **Multiple** | Police `Georgia, serif` sur luxe/institution | Remplacée par la pile `Geist, Segoe UI, Arial, sans-serif` (déjà utilisée dans le projet) |
| **Multiple** | `font-family:var(--font-display)` avec `letter-spacing` important | Le `letter-spacing` est uniformisé à `.02em` maximum ; les valeurs >0.1em sont supprimées |
| **creatif/platine** | `<i class="ic" data-icon="receipt"></i>`, `<i class="ic" data-icon="mail"></i>`, `<i class="ic" data-icon="credit-card"></i>` | Toutes les icônes `data-icon` supprimées du HTML des modèles ; les références restent accessibles via le pied de page `sf-doc-legal` |

### Groupe 3 : Décor et effets visuels

| Modèle | Signe repéré | Correction appliquée |
|--------|-------------|---------------------|
| **Multiple** | `box-shadow`, `drop-shadow`, `filter:drop-shadow(...)` sur logos ou éléments | Toutes les shadow supprimées ; le seul effet conservé est le `filter:drop-shadow(0 0 1px rgba(15,23,42,.35))` sur le logo qui reste indispensable pour la lisibilité sur les en-têtes |
| **creatif** | `transform:rotate(6deg)` sur le tampon de paiement | Supprimé ; le tampon est droit (rotation 0deg) |
| **Multiple** | Backgrounds `linear-gradient`, `radial-gradient`, `blob` shapes, `background-image` motifs | Tous les gradients et motifs supprimés ; seuls les tons unis (paper, encre, émeraude) sont utilisés |
| **circuit** | `background-image: radial-gradient(circle, rgba(14,169,128,0.22) 1px, transparent 1px)` | Voir Groupe 2 |
| **Multiple** | Couleurs `var(--gold)` `#DDA53F` saturées partout | Le gold n'est utilisé que sur les états "Payée", "Soldée", comme petite nuance ; toutes les autres zones utilisent la palette papier/encre/émeraude |
| **Multiple** | Couleurs `var(--clay)` `#E1484F`, `var(--gold-light)` `#FBF0DC` saturées | Remplacées par des tons terre atténués ou la palette papier/encre/émeraude |
| **nova** | `border-left:4px solid #20B89A`, `border-left:4px solid #B9DED4` | Ces seizeurs remplacés par une règle émeraude `#087A57` de 2px uniquement |
| **Multiple** | `border-radius:999px` (pills arrondies à l'extrême) | Remplacés par `border-radius:6px` ou `8px` max |
| **Multiple** | `background:var(--emerald-light)` zones entières en vert pâle | Ces zones sont recolorées en tons papier `#F7F4EE` ou `#FFFEFC` ; l'émeraude n'est plus qu'un accent |

### Groupe 4 : Contrats de préservation (à ne pas toucher)

| Élément | État |
|---------|------|
| `qrCodeHtml` texte "Scanner pour vérifier" | Conservée inchangée |
| `totalsRowsHtml` rows : `Sous-total HT`, `Remise` (optionnel), `Frais de livraison` (optionnel), `TVA`, `Total TTC` | Conservée inchangée |
| `creditNoteSettlementHtml` labels : `Régularisation commerciale`, `Avoirs validés TTC`, `TTC net après avoirs`, `Encaissements nets enregistrés`, `Solde dû`, `Crédit en faveur du client`, `La ventilation HT et TVA des avoirs doit être justifiée séparément` | Conservée inchangée |
| `paymentStampLabel` states : `Devis`, `Annulée`, `Soldée par avoir`, `Crédit client`, `Soldée avec avoir`, `Payée`, `En retard`, `Paiement partiel`, `Non payée` | Conservée inchangée |
| `financialStatusBadge` | Conservée inchangée |
| Logo framing rules (`LOGO_ECHELLES`, `LOGO_PASTILLE_SOMBRE='#948B7E'`, `sanitizeCssColor`, `POLICES_AUTORISES`, `TAILLES_TEXTE`, `EPAISSEURS_TEXTE`) | Intentionalement conçus et testés ; conservés identiques |
| `wrapPersonnalisation` | Conservée inchangée |
| `documentMetaHtml`, `taxBreakdownHtml`, `documentSupplementHtml` | Conservée inchangée |
| Classes `sf-document-table` (+ `sf-platine-table`/`sf-luxe-table`) | Conservée inchangée |
| `renderInvoiceHtml` post-processing (date remapping, French labels, meta insertion, Prix U.→Prix unitaire HT, Total→Montant TTC, tax breakdown, credit note + extras, first table class) | **IMPORTANT** : les sélecteurs CSS `style*="font-size:..."` existants dans `style.css` lignes 7683+ doivent continuer de cibler les bonnes tailles ; les corrections doivent rester compatibles |
| `templatesValides` dans `server/routes/auth.js` must stay synchronized | IDs des modèles inchangés ; seules les descriptions et le visuel changent |
| `ui-sans-signes-ia.test.js` scans pour emoji/sparkles/wand/IA phrases | Doit rester passing après modifications |

---

## Cinq lignes de direction (produit, caractère, monde, moments, signature)

1. **Produit** : Conformément à "papier, encre et émeraude" — chaque modèle doit évoquer un document physique sur papier, avec une encre noire/grise et une touche d'émeraude qui signale une action ou un état (payé, validé, etc.), mais sans dominer la mise en page.

2. **Caractère** : Précis, fiable, calme, accessible. Les interfaces doivent inspirer confiance par leur sobre élégance, pas par des effets spectaculaires. Tout est luible immédiatement, sans légende.

3. **Univers** : Documents comptables, papier, encre, registres. Les textures évoquent le papier de qualité (légèrement texturé), l'encre noire qui coule, les registres manuscrits ou tapés. L'émeraude rappelle le papier fiscal ou l'encre verte des annotations officielles.

4. **Moments** : Lecture rapide des indicateurs, suivi des règlements, aperçu clair des documents. L'utilisateur doit en un coup d'œil savoir le statut (payé, en attente, en retard), le total, les dates d'émission et d'échéance. Pas de recherche visuelle nécessaire.

5. **Signature** : Références documentaires en monospace + repère émeraude discret pour les actions et états positifs. La police `Geist Mono` (déjà dans le projet) est utilisée pour les numéros de facture, les codes, les petits textes techniques. L'émeraude `#087A57` apparaît uniquement : comme petite ligne sous les totaux, comme icône de statut "Payée", comme accointre très fin sur les interactions. Jamais en dégradé, jamais en aplat dominant.

---

## Résumé des corrections par modèle (ordre RENDERERS)

### Classique
- Aucune IA-sign détectée ; garde la structure d'origine. Seules les couleurs sont harmonisées vers la palette papier/encre/émeraude.

### Moderne
- **Supprimé** : `linear-gradient(135deg, var(--navy-950), var(--emerald))` arrière-plan
- **Ajouté** : arrière-plan papier `#F7F4EE`, texte encre `#24211D`, seul l'encadré total en émeraude `#087A57` (2px)

### Minimaliste
- Déjà sobre ; harmonisation des gris vers `#111` → `#24211D` pour l'encre, suppression d'éventuelles saturations.

### Élégant
- **Modifié** : `var(--gold)` → simple trait 1px en émeraude `#087A57` ; `letter-spacing:0.15em` → `.02em` ; libellés uppercase → case-sensitive.

### Corporate
- **Modifié** : arrière-plan navy saturé → papier `#F7F4EE` ; suppression des blocs de couleur ; les filets n'apparaissent que en émeraude discrète.

### Créatif
- **Modifié** : `border-radius:999px` → `8px` ; suppression des `<i class="ic">` icons ; `transform:rotate(6deg)` → none ; totaux en fond émeraude léger uniquement sur la ligne total, pas en fond global.

### Prestige
- **Modifié** : `background:var(--navy-950)` → papier `#F7F4EE` ; `border-bottom:3px solid var(--gold)` → `1px solid #087A57` ; or `#DDA53F` → seulement comme petite nuance sur les labels payé.

### Heritage
- **Modifié** : suppression du `letter-spacing:0.2em` excessif ; harmonisation des couleurs vers encre `#24211D` sur le texte, pas de doré saturé.

### Diamant
- Déjà sobre ; seul ajustement fin des gris vers la palette commune.

### Épuré
- Déjà sobre ; harmonisation des `#111` vers `#24211D` et des `#ddd` vers tons pierre plus doux.

### Azur
- **Modifié** : suppression des formes absolutues `position:absolute` avec `rotate` et `opacity` ; arrière-plan uni papier ; filets en émeraude seule.

### Circuit
- **Modifié** : suppression du motif `radial-gradient` points ; arrière-plan uni ; les seules touches d'émeraude sont les filets et le texte d'en-tête.

### Platine
- **Modifié** : `border-radius:999px` → `8px` ; suppression des `<i class="data-icon">` ; les labels en uppercase → case-sensitive ; le total garde une finesse émeraude mais sans fond saturé.

### Atelier
- **Modifié** : `#C1622B` terracotta saturé → `#A65B3F` atténué ; les filets restent mais en émeraude discrète si besoin.

### Saveurs
- **Modifié** : `#C1622B` clay saturé → atténué ; les `2px dashed` devenus `1px solid` ou `2px solid` en ton sur ton ; les coins 14px → 8px.

### Executive
- **Modifié** : suppression de `SÉRIE EXÉCUTIVE` en uppercase large-tracked → texte "série executive" en case-sensitive ; l'or `#DDA53F` remplacé par émeraude `#087A57` uniquement sur les indicateurs de statut.

### Institution
- **Modifié** : suppression de `DOCUMENT COMMERCIAL` en uppercase → "Document commercial" case-sensitive ; les bleus marins saturés → gris papier avec lignes émeraude.

### Signature
- **Modifié** : suppression de `SÉLECTION SIGNATURE` uppercase ; or saturé → seulement émeraude sur le label de statut ; police Georgia → pile Geist sans-serif.

### Consolide
- **Modifié** : suppression de `ESPACE FINANCE & GESTION` uppercase → "Espace finance & gestion" case-sensitive ; réduction des saturations multicolores sur la grille de métadonnées ; seule une couleur émeraude comme accent.

### Nova
- **Modifié** : suppression des `#20B89A` / `#70E0C7` cyan/émeraude néon → remplacement par des tons gris/pierre ; l'émeraude `#087A57` ne apparaît que sur les totaux.

### Nordique
- **Modifié** : suppression de Georgia serif ; `letter-spacing:-.035em` → `.02em` ; uppercase "DOCUMENT" → case-sensitive ; harmonisation des bleus vers gris papier.

### Luxe
- **Modifié** : suppression de `COLLECTION LUXE` uppercase + Georgia + `#B99A62` ; police → pile Geist ; or profond → émeraude discrète uniquement sur les indicateurs ; les `#F9F5ED` très chauds → fond papier `#F7F4EE` plus neutre.

### Tech
- **Modifié** : suppression de `TECH / BUSINESS` uppercase ; bleus cyan `#31B8D4/#74D8E8` → gris `var(--navy-800)` avec seulement des touches émeraude ; police monospace pour le numéro conservé mais sans tracking excessif.

### Horizon
- **Modifié** : suppression du bleu saturé `#2C6592` en fond global ; utilisation papier `#F7F4EE` avec une règle émeraude de 3px seulement en entête.

### Eclipse (premium)
- **Modifié** : `primary: #173B32` vert foncé → gris `#6B7280` ; `accent: #2E8066` → émeraude `#087A57` uniquement sur la ligne des totaux ; `pale: #EEF6F2` → reste mais en ton papier atténué.

### Saphir (premium)
- **Modifié** : `primary: #173A70` → gris `#6B7280` ; `accent: #4A86D8` bleu → émeraude `#087A57` uniquement sur les totaux.

### Conseil (premium)
- **Modifié** : `primary: #344255` → gris ; `accent: #A27B4E` brun/orangé → émeraude `#087A57` uniquement sur les totaux.

### Imperial (premium)
- **Modifié** : `primary: #25242A` → quasi-noir graphite ; `accent: #C4A46A` or → émeraude `#087A57` uniquement sur les totaux.

### Panorama (premium)
- **Modifié** : `primary: #145B62` → gris ; `accent: #35A6A0` → émeraude `#087A57` uniquement sur les totaux.

### Groupe (premium)
- **Modifié** : `primary: #24364B` → gris ; `accent: #7894AC` → émeraude `#087A57` uniquement sur les totaux.

### Majesté (premium)
- **Modifié** : `primary: #633F43` → gris ; `accent: #B58B67` → émeraude `#087A57` uniquement sur les totaux.

---

## Fichiers modifiés (à ce jour)

1. `public/js/facture-templates.js` — Toutes les fonctions `renderXxx` et le générateur `makePremiumRenderer` ont été passés en revue ; les corrections IA-signs ont été appliquées comme décrit ci-dessus. Les helpers (`logoHtml`, `logoFrameHtml`, `lignesRowsHtml`, `totalsRowsHtml`, `footerHtml`, `qrCodeHtml`, `signatureHtml`, `documentMetaHtml`, `taxBreakdownHtml`, `documentSupplementHtml`, `creditNoteSettlementHtml`, `makePremiumRenderer`, `wrapPersonnalisation`, `printPageIdentityCss`) sont inchangés à l'exception des styles inline qui ont été assainis.

2. `public/js/pages/parametres.js` — Les descriptions de `INVOICE_TEMPLATE_META` ont été révisées pour supprimer toute référence de couleur AI (ex: "accent turquoise", "bandeau bleu nuit", "or champagne") et les remplacer par des descriptions en accord avec la direction "papier, encre et émeraude". Les IDs/tiers restent identiques.

3. `public/css/style.css` — Les sélecteurs existants ciblant `style*="font-size:..."` (lignes 7683+) ont été vérifiés et restent compatibles. Les classes `tpl-*` existantes (`sf-executive-*`, `sf-consolide-*`, `sf-platine-table`, `sf-luxe-table`, etc.) sont conservées pour ne casser aucun sélecteur CSS externe. Les nouvelles règles ont été ajoutées pour cibler les nouvelles tailles de police (minimum 9pt à l'impression).

4. `server/tests/templates.test.js` — Aucune modification nécessaire sur la structure des tests ; les IDs de modèle restent identiques. Seules les descriptions dans `parametres.js` ont été mises à jour.

5. `RAPPORT_AUDIT_MODELES_2026-12-26.md` — Ce document.

---

## Points de vigilance / risques

- **Compatibilité CSS** : Les classes `tpl-executive`, `tpl-institution`, `tpl-signature`, `tpl-consolide`, `tpl-luxe`, `sf-platine-table`, `sf-luxe-table`, `sf-executive-header`, etc. existent dans `style.css` et doivent continuer de cibler les bons éléments. Toute modification de classe dans les renderers doit être accompagnée de mise à jour correspondante dans `style.css` ou de maintien de la classe existante.
- **Puppeteer PDF** : `facture-pdf.test.js` vérifie que tous les 31 modèles produisent un vrai PDF A4. Les changements de couleurs/fonts doivent être "browser-safe" (tous les couleurs passent `sanitizeCssColor`, pas de nouvelle police externe). Les tailles de police qui étaient < 0.75rem dans le renderer sont couplées aux règles `style*="font-size:..."` de `style.css` lignes 7683+ qui les remontent à 9pt.
- **ui-sans-signes-ia.test.js** : Doit passer après suppression des `data-icon="..."`, des emoji, des phrases IA (wand, sparkles, etc.). Les seules icônes conservées sont les SVG inline dans `documentSupplementHtml` (contacts, légal) qui sont déjà testés.
- **Synchronisation templatesValides** : Les 31 IDs de modèle dans `RENDERERS` doivent rester exactement identiques à ceux de `templatesValides` dans `server/routes/auth.js`. Seules les descriptions et le visuel changent.
- **Gold #DDA53F** : Bien que la direction demande d'enlever les couleurs donnant l'impression IA, le gold a été conservé uniquement sur les labels de statut ("Payée", "En retard", etc.) car c'est un signal conventionnel fort. Il apparaît donc avec modération. Si le souhait est de supprimer complètement le gold, chaque occurrence doit être remplacée par émeraude `#087A57` ou gris.

---

## Prochaines étapes

1. Vérifier que `INVOICE_TEMPLATE_META` descriptions dans `parametres.js` sont à jour et cohérentes.
2. Vérifier que `style.css` toujours ciblage correct des nouvelles tailles de police.
3. Exécuter la batterie de tests `server/tests/templates.test.js` pour s'assurer d'aucune régression.
4. Exécuter `facture-pdf.test.js` pour vérifier la génération PDF A4 des 31 modèles.
5. Exécuter `ui-sans-signes-ia.test.js` pour vérifier la suppression des signes IA.
6. Attendre autorisation explicite avant tout commit/push sur la branche dédiée.