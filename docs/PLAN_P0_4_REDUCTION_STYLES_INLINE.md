# Plan P0-4 — Retirer `'unsafe-inline'` de `style-src`

**Date :** 21 décembre 2026
**Branche :** `plan/p0-4-style-src-20261221`
**Base :** `origin/main` au commit `92c0992d`
**Statut :** cadrage uniquement — aucune modification de code applicatif dans ce document.

## 1. Contexte

Le risque **P0-4** du registre (`docs/guides/RISK_REGISTER.md`) reste partiellement traité :

- le web same-origin utilise le cookie HttpOnly et la protection CSRF ;
- `script-src` n'autorise plus `'unsafe-inline'` et `script-src-attr 'none'` est en place ;
- **mais** `style-src` contient encore `'unsafe-inline'` dans `server/middleware/security-headers.js` (ligne 49) :

```js
"style-src 'self' 'unsafe-inline' https://fonts.googleapis.com"
```

Le commentaire du middleware relie cette exception aux attributs `style="..."` et blocs `<style>` hérités du frontend. Ce plan borne le travail nécessaire pour retirer cette exception sans casser l'interface, l'impression, les PDF ni les thèmes.

## 2. Inventaire statique (21 décembre 2026)

Méthode : analyse statique par expression régulière sur `public/` hors exclusions existantes (`public/js/lib/`, `public/ux-prototype/`). Les comptes sont indicatifs et seront affinés à chaque phase ; ils servent au dimensionnement.

### 2.1 Pages HTML (43 fichiers)

| Élément | Volume |
|---|---:|
| Attributs `style="..."` | **340** |
| Blocs `<style>` | **13** (hors `ux-prototype`) |
| Gestionnaires `onclick`/`on*` inline | 0 |
| Scripts inline exécutables | 0 |

Top fichiers pour les attributs `style=` :

| Fichier | Attributs `style=` |
|---|---:|
| `public/parametres.html` | 35 |
| `public/comptabilite.html` | 34 |
| `public/achats.html` | 27 |
| `public/support.html` | 21 |
| `public/confidentialite.html` | 19 |
| `public/conditions.html` | 18 |
| `public/nouvelle-facture.html` | 14 |
| `public/factures-recurrentes.html` | 12 |
| `public/finances.html` | 12 |
| `public/verifier.html` | 11 |
| `public/produits.html` | 11 |
| `public/login.html` | 10 |

Fichiers HTML contenant un bloc `<style>` : `assistant-ia.html`, `automatisations.html`, `consulter.html`, `crm.html`, `facture-detail.html`, `facture-ia.html`, `groupe-entreprise.html`, `invitation.html`, `offline.html`, `paiement.html`, `parametres.html`, `portail-client.html`, `verifier.html`.

### 2.2 JavaScript (27 fichiers générateurs de `style=`)

| Élément | Volume |
|---|---:|
| Attributs `style="..."` dans des chaînes/templates JS | **721** |
| dont statiques | 673 |
| dont interpolés/dynamiques | 48 |
| Affectations CSSOM `.style.<prop> =` | 65 (non bloquées par CSP) |
| `style.cssText =` | 3 |
| `setAttribute('style', ...)` | 0 |
| `createElement('style')` | 1 (`public/js/pages/facture-detail.js:86`) |

Le point structurant est **`public/js/facture-templates.js`** : **600 attributs `style=`** (560 statiques, 40 dynamiques), soit l'essentiel du volume. Ce fichier porte les **19 modèles de facture/devis** utilisés par :

- `public/parametres.html` (aperçu des modèles) ;
- `public/facture-detail.html` (rendu écran + **capture Puppeteer pour le PDF**, `server/utils/pdf.js`) ;
- `public/consulter.html` (consultation publique) ;
- les tests `server/tests/templates.test.js` et `server/tests/personnalisation.test.js`.

Autres fichiers JS générateurs notables : `verifier.js` (31), `facture-ia.js` (17), `abonnement-retour.js` (11), `invitation.js` (10), `groupe-entreprise.js` (7), `paiement.js` (6), `auth-slider.js` (5), `aide.js` (5).

### 2.3 Dépendances CSS non bloquées ou hors périmètre

- Les affectations CSSOM (`element.style.color = ...`, `style.setProperty(...)`, `style.cssText = ...`) ne sont **pas bloquées** par `style-src` sans `'unsafe-inline'` (à confirmer par recette navigateur/staging) ; elles peuvent rester, sauf `cssText` si un contrôle plus strict est souhaité.
- `server/routes/audit-events.js` injecte un `<style>` dans un HTML rendu par `genererPdfDepuisHtml()` (`page.setContent`, JavaScript désactivé, requêtes réseau bloquées) : cet HTML ne traverse pas la CSP HTTP du serveur. Hors périmètre immédiat, à documenter.
- `/api/docs` (Swagger) est déjà exclu de la CSP par le middleware.
- `public/ux-prototype/` et `public/js/lib/` sont exclus des tests CSP existants ; ne pas les inclure sans décision dédiée.

## 3. Contraintes et risques

1. **PDF et impression (critique)** : `facture-detail.html` contient un bloc `<style>` de ~3 Ko avec `@page`, `@media print`, largeurs A4, `print-color-adjust`, et `facture-detail.js` injecte dynamiquement `sf-print-page-identity` (`createElement('style')`). Une CSP stricte bloquerait ces deux éléments et casserait la mise en page PDF. Toute migration doit être vérifiée **à l'écran ET en impression/PDF** (marges, sauts de page, colonnes, totaux, en-têtes/pieds), conformément à `AGENTS.md`.
2. **Personnalisation entreprise** : les 40 styles dynamiques de `facture-templates.js` interpolent couleurs (`config.primary`, `accent`, `pale`, `line`), tailles, police et filigrane. Solution cible : classes CSS stables + **variables CSS personnalisées** injectées via CSSOM (`conteneur.style.setProperty('--facture-primary', valeur)`), non bloquées par CSP, ou attributs `data-*` avec valeurs limitées à un ensemble validé.
3. **19 modèles de facture** : ne pas régresser l'apparence ni casser les assertions existantes de `templates.test.js` (modèles, styles et personnalisation) et `personnalisation.test.js`.
4. **Thèmes clair/sombre** : les blocs `<style>` des pages publiques (`consulter.html`, `offline.html`, `verifier.html`, etc.) manipulent des variables `--*` et `data-theme` ; l'externalisation en CSS doit préserver les deux thèmes.
5. **Service worker** (`public/sw.js`) : les nouveaux fichiers CSS doivent être ajoutés à `SHELL_FILES` et la version de cache incrémentée (P1-3 : bump v11 existant).
6. **Tests existants** : `server/tests/security-headers.test.js:40` affirme aujourd'hui la présence de `'unsafe-inline'` dans `style-src`. Il devra être remplacé par une assertion d'absence **au moment de la bascule CSP**, pas affaibli.
7. **Pages publiques et hors session** : `facture-detail.html`, `consulter.html`, `verifier.html`, `paiement.html`, `abonnement-retour.html`, `invitation.html`, `offline.html`, `login.html`, `register.html` doivent être contrôlées séparément.
8. **Recette** : la CI dispose déjà d'une étape « Recette visuelle responsive avec données extrêmes ». Le plan doit ajouter les contrôles 320 px, zoom 200 %, libellés longs, états vides, compteurs importants, textes traduits, et la vérification PDF/impression.

## 4. Découpage proposé

Chaque phase peut faire l'objet d'une PR dédiée, dans l'ordre, sans basculer la CSP avant la dernière.

### Phase 0 — Garde-fous de non-régression

- Ajouter `server/tests/csp-no-inline-style.test.js` avec des tests statiques (mêmes exclusions que `csp-no-inline.test.js` : `public/js/lib/` et `public/ux-prototype/`) :
  - aucun attribut `style=` dans les pages HTML publiques au-delà du budget ;
  - aucun bloc `<style>` dans les pages HTML publiques au-delà du budget ;
  - aucun attribut `style=` généré dans les chaînes/templates JS au-delà du budget ;
  - aucun `createElement('style')` au-delà du budget.
- Le budget de dette est **explicite et par fichier** (`BASELINE` dans le test) : volumes figés au 21 décembre 2026 (340 attributs HTML, 13 blocs `<style>`, 721 attributs JS, 1 `createElement('style')`). Il ne peut jamais être augmenté ; toute réduction doit mettre à jour le budget dans le même changement. La phase 5 supprime le budget et exige zéro.
- Ce dispositif garde la CI verte pendant la migration tout en bloquant toute nouvelle dette (pas d'exclusion globale silencieuse).
- **Sortie :** tests ajoutés et verts, aucune modification du comportement.

### Phase 1 — Externaliser les blocs `<style>` des pages HTML

- Déplacer les 13 blocs `<style>` vers des feuilles CSS dédiées (`public/css/<page>.css` ou regroupement par famille) sans changer les règles.
- Supprimer l'injection `createElement('style')` de `facture-detail.js` en produisant les règles de `printPageIdentityCss` dans une feuille externe ou via des variables CSS/`@page` compatibles.
- Ajouter les nouveaux CSS à `SHELL_FILES` de `public/sw.js` et incrémenter la version de cache.
- **Vérification :** rendu écran + impression/PDF de `facture-detail.html` et des pages publiques ; thèmes clair/sombre ; tests existants `templates.test.js` / `personnalisation.test.js`.
- **Sortie :** 0 bloc `<style>` dans les pages HTML, PDF/impression inchangés.

### Phase 2 — Remplacer les attributs `style=` des pages HTML

- Introduire des classes utilitaires dans `public/css/style.css` en réutilisant les tokens existants (couleurs, espacements, rayons, ombres). Ne créer une nouvelle échelle que si aucun token ne correspond.
- Remplacer les 340 attributs `style=` (en priorité `parametres.html`, `comptabilite.html`, `achats.html`, `support.html`, `confidentialite.html`, `conditions.html`).
- Conserver les états `:hover` conditionnés à `(hover: hover) and (pointer: fine)` et les retours `:active`.
- **Vérification :** revue visuelle avec le tableau `Before | After | Why` du skill `emil-design-eng` pour les composants concernés ; 320 px ; zoom 200 % ; libellés longs ; états vides.
- **Sortie :** 0 attribut `style=` dans les pages HTML publiques.

### Phase 3 — Migrer `facture-templates.js` (19 modèles)

- Créer une feuille dédiée (ex. `public/css/facture-templates.css`) contenant les classes des 19 modèles (`tpl-*`) et des composants de document.
- Remplacer les 560 styles statiques par des classes ; convertir les 40 styles dynamiques en variables CSS personnalisées injectées via CSSOM après rendu (ou attributs `data-*` bornés).
- Vérifier que `renderInvoiceHtml` et `printPageIdentityCss` ne produisent plus aucun attribut `style=` ni bloc `<style>`, y compris avec personnalisation entreprise (couleurs, police, tailles, logo).
- Adapter/augmenter les tests `templates.test.js` et `personnalisation.test.js` sans affaiblir les assertions existantes.
- **Vérification obligatoire :** écran **et** PDF/impression pour un échantillon couvrant les 19 modèles (ou matrice raisonnée) : marges `@page`, sauts de page, colonnes, totaux, en-têtes/pieds, lisibilité ; taux de lignes denses (`invoice-doc--dense-print`) ; facture publique (`consulter.html`) ; génération PDF Puppeteer.
- **Sortie :** 0 `style=` généré par `facture-templates.js` ; tests PDF et modèles verts en CI.

### Phase 4 — Migrer les autres générateurs JS

- `verifier.js` (31), `facture-ia.js` (17), `abonnement-retour.js` (11), `invitation.js` (10), `groupe-entreprise.js` (7), `paiement.js` (6), `auth-slider.js` (5), `aide.js` (5), `api.js` (3), `clients.js`, `parametres.js`, `achats.js`, `comptabilite.js`, `dashboard.js`, `factures-recurrentes.js`, `portail-client.js`, `icons.js`, `crm.js`, `depenses.js`.
- Remplacer les générateurs de `style="..."` par des classes CSS ; conserver les affectations CSSOM si la recette confirme leur compatibilité CSP.
- **Sortie :** 0 attribut `style=` dans les chaînes JS (hors exclusions documentées et hors `genererPdfDepuisHtml`).

### Phase 5 — Bascule CSP et recette

- Modifier `server/middleware/security-headers.js` :
  - `style-src 'self' https://fonts.googleapis.com` ;
  - optionnel : ajouter `style-src-attr 'none'` (interdit les attributs `style` résiduels) ;
  - ajuster/compléter les commentaires.
- Mettre à jour `server/tests/security-headers.test.js` : remplacer l'assertion de présence par l'absence de `'unsafe-inline'` dans `style-src` (sans affaiblir les autres assertions).
- Ajouter un test de non-régression vérifiant qu'aucune page publique ni script générateur ne réintroduit `style=` ou `<style>`.
- Recette complète :
  - CI : workflow `Tests Node.js et MySQL`, dont l'étape de recette visuelle responsive et la restauration de sauvegarde ;
  - navigateur réel : console sans violation CSP ;
  - 320 px, largeurs intermédiaires, desktop, zoom 200 % ;
  - libellés longs, champs absents, états vides, compteurs importants, textes traduits ;
  - thèmes clair/sombre ;
  - impression/PDF factures et devis (19 modèles, marges, sauts de page, totaux) ;
  - pages publiques sans session (`consulter`, `verifier`, `paiement`, `invitation`, `abonnement-retour`, `offline`, `login`, `register`) ;
  - essai sur appareil mobile physique iOS/Android si des changements tactiles/layout sont constatés (sinon le préciser explicitement).
- Mettre à jour `docs/guides/RISK_REGISTER.md` (P0-4 : réduction de `style-src` actée, reste le mobile Bearer et la recette physique) et, le cas échéant, `docs/guides/SECURITY_REPORT.md` / `README.md`.

> **Dépendance :** la CSP stricte ne doit être activée qu'après la fin des phases 1 à 4 et la validation de la recette, idéalement d'abord en staging avant la production.

## 5. Critères d'acceptation (DoD)

1. En-tête `Content-Security-Policy` : `style-src` sans `'unsafe-inline'`, test de non-régression vert.
2. Aucun attribut `style=` dans les pages HTML publiques ni dans les chaînes/templates JS générateurs (hors exclusions documentées et hors HTML `genererPdfDepuisHtml`).
3. Aucun bloc `<style>` dans les pages HTML publiques ; plus de `createElement('style')`.
4. Les 19 modèles de facture/devis s'affichent et s'impriment correctement (écran + PDF) avec et sans personnalisation entreprise ; `templates.test.js`, `personnalisation.test.js` et `facture-pdf.test.js` verts en CI.
5. Recette visuelle CI verte ; contrôles 320 px, 200 %, libellés longs, états vides et thèmes effectués et tracés.
6. Service worker : nouveaux CSS préchargés, version de cache incrémentée ; `csp-no-inline.test.js` (test SW) vert.
7. Aucun changement des calculs de facturation, de TVA, des soldes, des règles comptables OHADA, des contrats API ou des contrôles de sécurité.
8. Aucun paiement réel activé.

## 6. Estimation indicative

| Phase | Contenu | Volume | Estimation |
|---|---|---:|---:|
| 0 | Tests de garde | 1–2 fichiers de test | 0,5 j |
| 1 | Externalisation `<style>` + `facture-detail` | 13 pages + 1 JS | 1–1,5 j |
| 2 | Attributs `style=` HTML | 340 attributs, ~35 pages | 2–3 j |
| 3 | Modèles de facture | 600 styles, 19 modèles, PDF | 3–5 j |
| 4 | Autres générateurs JS | ~121 styles, 19 fichiers | 1,5–2,5 j |
| 5 | Bascule CSP + recette | middleware, tests, recette | 1–2 j |
| **Total** | | | **~9–14 j** (hors temps de recette staging) |

## 7. Hors périmètre de ce plan

- Migration du client mobile Capacitor hors du contrat Bearer (P0-4 reste partiel sur ce point).
- Recette matérielle iOS/Android physique (à planifier séparément).
- Suppression de `unsafe-eval` ou durcissement d'autres directives CSP (`img-src data: https:`, CDN Chart.js).
- Nettoyage de `public/ux-prototype/` et `public/js/lib/`.
- Toute modification de facturation, TVA, comptabilité ou paiement.
