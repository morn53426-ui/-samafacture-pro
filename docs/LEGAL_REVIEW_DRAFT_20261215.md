# Dossier de relecture juridique — CGU et confidentialité (brouillon)

**Statut : brouillon de travail destiné à un juriste. Ce n'est ni un avis juridique ni une attestation de conformité.**
Aucune page publiée n'est modifiée par ce document. `TERMS_VERSION` et `PRIVACY_VERSION` (`2026-11-13`) restent inchangées : changer la version ferait ré-accepter les textes aux utilisateurs, ce qui ne doit se faire qu'après validation.

Les champs `[À FOURNIR]` dépendent de l'exploitant. Ils ne sont volontairement pas inventés.

## 1. Ce que dit le texte actuel et ce que fait le code

| Texte actuel | Réalité dans le code | Action pour le juriste / l'exploitant |
|---|---|---|
| CGU §4 : « exporter ou supprimer à tout moment via la réinitialisation » | La réinitialisation supprime les données transactionnelles. L'export complet (PR #388) et la clôture de compte (PR #389) existent **seulement en PR non fusionnées**. La clôture ferme l'accès et conserve les écritures comptables, elle ne supprime rien. | Reformuler §4 après fusion : export, clôture, conservation comptable. Ne pas promettre une « suppression à tout moment » si la loi impose de conserver des pièces. |
| Confidentialité §5 : suppression complète « contactez le support » | Pas de procédure de suppression définitive documentée. | Définir qui traite la demande, sous quel délai, et ce qui est conservé. |
| Confidentialité §2 : hébergement, prestataires, durées « à indiquer » | Non renseignés. | `[À FOURNIR]` : pays et hébergeur de l'API, MySQL, Redis, sauvegardes, SMTP. |
| CGU §6 : paiements ponctuels, sans renouvellement | Route de paiement d'abonnement renvoyant 503 tant que non configurée. | Fixer la durée commerciale, l'annulation, le remboursement, la rétractation. |
| CGU « Dernière mise à jour : à compléter » | — | Mettre la date au moment de la publication. |
| Confidentialité §6 : analytique par empreinte HMAC | Identifiant de session d'onglet, chemin sans paramètres, pas d'IP. | Confirmer si cette mesure est licite sans consentement, et sa durée. |

Éléments techniques existants à décrire dans la politique (une fois fusionnés) :
- Vérification d'e-mail (PR #391) et 2FA administrateur par application d'authentification (PR #392) : mesures de sécurité, à ne pas annoncer avant mise en production.
- Journal d'audit signé (HMAC) des événements sensibles, dont `account.closed`.
- Jetons de session révocables (`token_version`).

## 2. Informations à fournir par l'exploitant

- `[À FOURNIR]` Dénomination, forme juridique, pays d'établissement, adresse, numéro d'immatriculation.
- `[À FOURNIR]` Contact confidentialité (e-mail) et nom d'un éventuel délégué / point focal.
- `[À FOURNIR]` Pays d'hébergement et liste des sous-traitants réellement utilisés. Candidats vus dans le code : Wave, PayDunya, serveur SMTP, Google OAuth (facultatif), Sentry (facultatif), CDN de polices.
- `[À FOURNIR]` Durées de conservation par catégorie (voir §3).
- `[CONFIRMÉ 2026-12-21]` Droit applicable et juridiction : droit sénégalais, juridiction de Dakar (choix de l'exploitant ; à confirmer par le juriste lors de la rédaction finale).
- `[À FOURNIR]` Délai de réponse aux demandes de droits d'accès, rectification, export, clôture.

## 3. Durées de conservation à arbitrer (aucune valeur proposée comme définitive)

| Catégorie | Question à trancher | Vérification technique |
|---|---|---|
| Écritures et factures | Durée légale de conservation des pièces comptables applicable (OHADA / droit local), à confirmer par un expert-comptable | La clôture de compte conserve tout |
| Compte fermé | Combien de temps garder l'accès fermé avant purge éventuelle | Aucune purge automatique n'existe |
| Journaux serveur et erreurs | Durée | À mesurer en production |
| Sauvegardes | Durée et lieu, copie hors site | Restauration non prouvée, stockage distant à fournir par l'utilisateur |
| File PDF (Redis) et PDF orphelins | Durée de purge | À définir |
| Jetons e-mail / réinitialisation | Expiration déjà codée (24 h pour la vérification d'e-mail) | Confirmer pour les autres jetons |
| Paiements | Références de transaction conservées | Selon règles fiscales |

## 4. Points de rédaction à soumettre au juriste

1. **Rôles** : SunuPilot est probablement responsable de traitement pour les comptes utilisateurs, mais l'entreprise cliente est responsable pour les données de ses propres clients et SunuPilot agit alors comme sous-traitant. Un accord de traitement de données est-il nécessaire ?
2. **Base légale** par traitement (exécution du contrat, obligation légale, intérêt légitime). Éviter un consentement générique.
3. **Formalités** auprès de la CDP (Sénégal) et règles de transfert hors du pays.
4. **Clause de limitation de responsabilité** (§7) : valable pour des factures et déclarations fiscales ? Mention d'outil d'aide, pas de conseil comptable ou fiscal.
5. **Facture électronique** : aucune mention de conformité à un régime officiel ne doit figurer tant qu'il n'est pas établi.
6. **Modification des CGU** : « la poursuite de l'utilisation vaut acceptation » est-il suffisant, ou faut-il une ré-acceptation explicite (mécanisme `terms_version` déjà présent à l'inscription) ?
7. **Mineurs** : âge minimal d'utilisation.
8. **Suspension / clôture par l'exploitant** : motifs, préavis, restitution des données.

## 5. Plan de publication proposé (après validation, pas avant)

1. Le juriste valide ou corrige ce dossier et les deux pages.
2. L'exploitant renseigne les champs `[À FOURNIR]`.
3. Une PR distincte met à jour `public/conditions.html` et `public/confidentialite.html`, retire la mention « modèle à valider », met la date et bumpe les deux versions.
4. Les PR #388, #389, #391 et #392 sont fusionnées avant, afin que le texte décrive des fonctions réelles.
5. Test : inscription avec acceptation, et vérification des tests qui assertent les versions.

## 6. À ne pas faire

- Écrire « conforme RGPD » ou « conforme CDP ».
- Annoncer une fonction non fusionnée comme disponible.
- Insérer une identité juridique ou une durée supposée dans une page publique.
