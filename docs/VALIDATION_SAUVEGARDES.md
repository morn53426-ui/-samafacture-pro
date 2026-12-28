# Validation des sauvegardes et restaurations — état préproduction

**Branche :** `fix/sunupilot-preproduction-hardening-20261220`  
**Date :** 20 décembre 2026

> **Aucune sauvegarde de production n'a été modifiée, restaurée ou supprimée.** Aucun bucket S3 réel n'a été contacté et aucune restauration réelle n'a été exécutée dans le cadre de cette branche. Une sauvegarde qui n'a pas été restaurée avec succès dans une base isolée n'est pas une preuve de restauration opérationnelle.

## 1. Ce qui est implémenté sur `main`

- Sauvegardes chiffrées créées dans le volume Docker local `app_backups` (voir `docs/guides/BACKUP_OFFSITE_RUNBOOK.md`).
- Réplication hors site optionnelle vers un stockage compatible S3 via `server/services/backup-offsite.js` (signature AWS SigV4 intégrée, sans dépendance externe), avec relecture complète de l'objet distant et vérification d'empreinte SHA-256.
- Chaque réplication validée publie désormais un manifeste `<préfixe>/_monitor/latest.json` ; la commande `npm run backup:offsite:check` vérifie la fraîcheur, puis relit l'archive distante pour comparer SHA-256 et taille. Cette fonction est testée contre un serveur S3 simulé.
- Le contrôle doit être planifié depuis un hôte indépendant avec des identifiants S3 en lecture seule ; une URL Healthchecks.io facultative permet d'envoyer les pings de succès/échec.
- Refus HTTP en production des archives non chiffrées et des configurations S3 non sécurisées.
- Garde-fou de restauration : `RESTORE_ALLOW_NON_EMPTY=true` est refusé lorsque `NODE_ENV=production`, avant tout import.

## 2. Résultats des tests automatisés locaux

Un lot groupé de 22 fichiers (comptabilité, paiements, sauvegardes) a été rejoué sur la base de test neuve `samafacture_test_clean` : **113 tests, 108 réussis, 0 échec, 5 ignorés**, code de sortie 0. Les fichiers de sauvegarde concernés sont `backup.test.js`, `backup-offsite.test.js`, `restore-backup-roundtrip.test.js` et `restore-backup-safety.test.js`.

La syntaxe Docker Compose a été validée à vide (`docker compose config --quiet`, code de sortie 0 avec des valeurs d'interpolation fictives, fichier `.env` temporaire supprimé immédiatement après). Le daemon Docker n'étant pas disponible, **aucun conteneur n'a été démarré** et aucune restauration réelle n'a été effectuée.

Les tests `restore-backup-safety.test.js` peuvent ignorer certaines assertions sous Windows (scripts POSIX `/bin/sh`), couvertes par la CI Linux. Les tests de sauvegarde/réplication utilisent des serveurs ou fichiers simulés : ils ne prouvent pas l'accès à un bucket réel ni une restauration de bout en bout.

## 3. Validations externes restant à effectuer

### 3.1 Configuration opérateur

- [ ] `BACKUP_ENABLED=true`, `BACKUP_ENCRYPTION_KEY` forte et conservée dans un coffre de secrets séparé du VPS et du bucket (sa perte rend les archives inutilisables).
- [ ] Bucket distant dans un compte/projet indépendant de l'hébergement de l'application.
- [ ] Versioning / protection contre suppression et politique de rétention configurés côté fournisseur.
- [ ] Variables `BACKUP_OFFSITE_*` / `BACKUP_S3_*` renseignées hors dépôt (voir `docs/guides/BACKUP_OFFSITE_RUNBOOK.md` et `.env.example`).
- [ ] Configurer le contrôle `backup:offsite:check` sur un hôte indépendant, ses identifiants S3 en lecture seule et le service d'alerte (ex. Healthchecks.io). Le code et le test simulé existent ; la configuration réelle reste à faire.

### 3.2 Preuves à produire en staging

- [ ] Déclencher une sauvegarde de staging et vérifier que l'archive existe, n'est pas vide et que `gzip -t archive.sql.gz` réussit.
- [ ] Vérifier la réplication S3, l'empreinte SHA-256 de l'objet distant et la conservation de l'archive locale.
- [ ] Restaurer l'archive dans une **base de test temporaire distincte**, jamais par-dessus staging ou production.
- [ ] Vérifier les tables, les comptes de test, les factures et les montants restaurés.
- [ ] Simuler un échec S3 et vérifier que l'archive locale reste disponible et que la journée n'est pas marquée sauvegardée à tort.
- [ ] Consigner le résultat, la durée, l'emplacement de l'archive et mesurer RPO/RTO. Utiliser `docs/backup/RESTORE_DRILL_REPORT_TEMPLATE.md` et archiver une preuve expurgée.
- [ ] Vérifier que `RESTORE_ALLOW_NON_EMPTY=true` est bien refusé avec `NODE_ENV=production`.

### 3.3 Limite de l'environnement local de cette branche

Le daemon Docker n'était pas disponible dans l'environnement de durcissement : la configuration Compose, les volumes et le healthcheck du worker PDF en conteneur restent à vérifier en staging. Aucune commande destructive (`docker compose down -v`, suppression de volume ou de sauvegarde) n'a été exécutée.

## 4. Statut

| Élément | Statut |
|---|---|
| Tests automatisés locaux | **Vert locaux** — lot groupé sans échec (5 ignorés préexistants, dont des scénarios POSIX) |
| Bucket S3 réel / réplication réelle | **Non testés — à faire par l'exploitant** |
| Restauration réelle dans une base isolée | **Non effectuée — obligatoire avant production** |
| Docker Compose / volumes staging | **Non vérifiés ici (daemon indisponible)** |
