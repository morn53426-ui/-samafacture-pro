# Audit sécurité — relevé partiel du registre signé

**Branche de code inspectée :** PR #349, HEAD `db9bbcdb5bd8d5c6c317f99446ecc4ce8ac13bab`.  
Les fichiers communs contrôlés avec #348 ont des blobs identiques pour `server/utils/audit-ledger.js` et `server/routes/audit-events.js`.

## 1. Contrôles observés dans le code

### Intégrité cryptographique

Dans `server/utils/audit-ledger.js` :

- HMAC-SHA-256 sur une représentation JSON stable des champs de l'événement.
- Dérivation HKDF avec séparation de domaine et version de clé.
- Support d'un keyring versionné via `AUDIT_LOG_HMAC_KEYRING`.
- En production, une clé HMAC dédiée ou `DATA_ENCRYPTION_KEY` est requise ; le repli sur `JWT_SECRET` est limité au non-production.
- Comparaison des empreintes avec `crypto.timingSafeEqual`.
- Vérification séquentielle par lots de 500 lignes.
- Snapshot de lecture cohérent sous isolation REPEATABLE READ pour éviter les faux positifs pendant une écriture concurrente.

### Sérialisation des écritures

- La tête de chaîne est créée ou retrouvée par `tenant_scope_id`.
- La ligne de tête est verrouillée avec `SELECT ... FOR UPDATE`.
- L'ajout d'un événement, l'insertion dans la table et la mise à jour de la tête sont réalisés dans la transaction détenue par le helper, ou via la connexion fournie par l'appelant.
- La clé unique `(tenant_scope_id, chain_sequence)` complète le verrouillage.

### Isolation et autorisations

Dans `server/routes/audit-events.js` :

- Les routes inspectées appliquent `requireAuth`, `resolveTenant` et `requirePermission`.
- Les lectures et exports filtrent par `tenant_scope_id`.
- Les réponses définissent des directives `no-store`.
- L'export CSV neutralise les cellules commençant par des caractères de formule après espaces/caractères de contrôle.
- Les sorties HTML du rapport PDF échappent les valeurs affichées.

Dans `server/middleware/tenant.js` :

- Les permissions `audit.read` et `audit.export` sont distinguées.
- Les rôles manager/comptable inspectés disposent de `audit.read`, mais pas de `audit.export`.
- Les exports nécessitent la permission explicite ou un rôle administrateur/propriétaire.

### Protection SQL

Dans la migration #349 `015_audit_ledger.sql` :

- Tables InnoDB séparées pour les événements et les têtes de chaîne.
- Index et contrainte unique par tenant/séquence.
- Triggers `BEFORE UPDATE` et `BEFORE DELETE` sur la table des événements.

La migration équivalente de #348 ne contenait pas ces deux triggers dans le fichier inspecté. Cette différence doit être réconciliée avant portage.

## 2. Risques et preuves encore manquantes

1. **Frontière de privilèges SQL non certifiée.** Les triggers de ligne ne remplacent pas une séparation entre compte applicatif DML et compte de migration/administration. Vérifier les droits effectifs : UPDATE, DELETE, TRUNCATE, DROP, ALTER et gestion des triggers.
2. **Atomicité des appels métier à prouver.** Le helper accepte une connexion existante, mais il faut vérifier que tous les événements critiques sont écrits dans la même transaction métier et que les échecs d'audit annulent bien l'opération correspondante.
3. **Redaction non exhaustive.** Le code masque certaines clés sensibles, les valeurs Bearer et les numéros de carte détectés. Une donnée personnelle insérée dans un champ libre non reconnu peut encore être conservée.
4. **Isolation tenant à tester de bout en bout.** Les filtres par tenant sont présents, mais les scénarios adversariaux d'export et de vérification inter-tenant ne sont pas validés dans cet audit.
5. **Rotation des clés à tester.** Vérifier la vérification d'historiques signés par anciennes versions et le comportement quand une clé d'historique manque.
6. **Persistance append-only.** Les triggers empêchent UPDATE/DELETE par ligne, mais ne constituent pas une protection contre toutes les opérations DDL ou une restauration administrative de la base.
7. **Permissions de migration.** La création des triggers dans le cycle de migration doit être compatible avec le compte de migration réellement utilisé et ne doit pas exiger des privilèges permanents excessifs pour le compte runtime.

## 3. Tests complémentaires exigés

- Deux écritures simultanées sur un même tenant : séquences contiguës, absence de double tête.
- Écritures simultanées sur deux tenants distincts : absence de blocage transversal injustifié.
- Échec d'insertion après verrouillage : rollback complet, aucune tête avancée.
- Altération de payload, hash, séquence ou clé : vérification invalide.
- Rotation de clé avec keyring historique : historique ancien toujours vérifiable.
- UPDATE/DELETE via rôle applicatif : refus SQL.
- Tentative contrôlée de TRUNCATE/DDL via le compte applicatif : refus par les privilèges.
- Export inter-tenant et rôle sans `audit.export` : refus et absence de fuite.
- Métadonnées avec secrets dans champs structurés et libres : politique de redaction testée.
- Export CSV ouvert dans Excel/LibreOffice : aucune formule injectable.

## 4. Statut

L'analyse est une revue de code ciblée sur la proposition #349 et les fichiers communs à #348. Aucun accès SQL réel, test d'intrusion, Gitleaks local, revue complète des routes ou vérification de configuration de production n'a été effectué. Aucun niveau de conformité ou de sécurité production n'est attribué.
