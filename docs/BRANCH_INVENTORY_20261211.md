# Inventaire exhaustif des branches Git — 11 décembre 2026

> **Repère historique :** ce document conserve l’instantané du 11 décembre 2026 à 09:07 UTC, établi sur l’ancien HEAD `59a4a383c2717dec488174dd0fb2f9bed2da8651`. Pour l’état après les fusions et la validation de 12:14 UTC, consulter [l’addendum post-fusions](POST_MERGE_STATUS_20261211_1214.md).


**Dépôt :** `morn53426-ui/-samafacture-pro`  
**Date du relevé :** 11 décembre 2026, après mise à jour des PR de suivi documentaire  
**Branche principale :** `main` — `59a4a383c2717dec488174dd0fb2f9bed2da8651`

## Méthode et périmètre

L'API GitHub a été paginée jusqu'à la dernière page pour :
- toutes les branches du dépôt (`GET /branches?per_page=100&page=N`) ;
- toutes les PR ouvertes et fermées (`GET /pulls?state=all&per_page=100&page=N`).

**Résultat de ce snapshot : 186 branches et 348 PR** : 73 ouvertes ; 275 fermées ; 175 fusionnées ; 100 fermées sans fusion.

## Classification des branches

| Classe exclusive | Nombre |
|---|---:|
| Tête d'au moins une PR ouverte | 73 |
| Tête de PR fusionnée, sans PR ouverte sur le même nom | 71 |
| Tête de PR fermée sans fusion, sans PR ouverte/fusionnée sur le même nom | 23 |
| Utilisée comme base de PR uniquement | 1 |
| Aucune association directe comme tête ou base de PR | 18 |
| **Total** | **186** |

Cette classification est une photographie des liens de PR connus de GitHub. Une PR fusionnée dans une branche empilée n'est pas une livraison dans `main`. Une branche sans lien direct de PR peut encore être référencée par des scripts, des workflows, des releases, d'autres branches ou des tâches de travail. **Aucune catégorie n'autorise une suppression.**

## Inventaire complet

| Branche | HEAD complet | Classe | PR en tête | PR dont elle est la base |
|---|---|---|---|---|
| `a11y/sidebar-escape-main-current-run15` | `69180203cc2c694c3de029873b360d43d0b487ca` | PR fusionnée | #200 fusionnée→main | — |
| `audit/compliance-lot0-current-main-20261126` | `ccccc50f63ec46ca03932d73539a58b464677ca4` | PR ouverte | #239 ouverte | — |
| `audit/fix-backup-and-runtime-20261110` | `9ea9a9aa00d4c3d4ef6e0a9a46f771a1912bedb5` | PR fermée sans fusion | #3 fermée sans fusion | — |
| `audit/fix-enterprise-migration-invitation-20261116` | `0b93cf9e37feb94d2b317924f16f3045db45a9e4` | PR fermée sans fusion | #62 fermée sans fusion | — |
| `audit/invoice-pdf-typography-print-20261118` | `7cb2d43cf3aadccb38e1a1a5d6c664a8db014c41` | PR fermée sans fusion | #90 fermée sans fusion | — |
| `audit/rapport-approfondi-2026-11-16-run2` | `1aee933103049ca9e0049ed76f00e4ff641c8aaa` | PR fusionnée | #55 fusionnée→main | — |
| `audit/senior-integration-20261125` | `03d063c427bbaeb10634259a356f9245a2d4454a` | PR fusionnée | #230 fusionnée→main | — |
| `audit/sunupilot-transfer-20261130` | `6818028daf434bccb64793cc8ed3ea83b966f0fa` | Aucune association PR directe | — | — |
| `audit/ui-runtime-pages-polish-20261113` | `094c34f33a457633e334b46538ff3bba606a4597` | PR fermée sans fusion | #11 fermée sans fusion | — |
| `automation/audit-fixes-20261116-0150` | `a423dca17e30edf84e6708cc470a6bf2ea995edb` | PR fusionnée | #46 fusionnée→main | — |
| `automation/opencode-guarded-automerge` | `3509b45a9e4b6244fdae566f1f9662357713a03e` | PR ouverte | #231 ouverte | — |
| `chore/audit-quick-wins-20261204` | `a889be4ed3f887f32ba399a9beba5505c5bf9b5b` | PR ouverte | #296 ouverte | — |
| `chore/audit-quick-wins-clean-pr-20261210` | `3e3a0731f10e67b16d83d6bb66afa6828199c098` | PR fusionnée | #335 fusionnée→main | — |
| `chore/ecc-quality-gates-20261126` | `3da19f216e07278596545c179e2c250575eb1a3f` | PR fusionnée | #232 fusionnée→main | — |
| `chore/lint-command-20261204` | `de0ae49426c8522273fd2d80e3ea1e47a8d3f0ab` | Aucune association PR directe | — | — |
| `ci/enable-stacked-pr-checks-20261128` | `3c96bc8696422e0f3811bd92f27864a2418f8d88` | PR ouverte | #247 ouverte | #246 |
| `ci/lint-history-protection-backend-20261122` | `e5a3194aeab3d7ef60f4c3b0cf04cf3d412564c8` | PR ouverte | #140 ouverte | — |
| `ci/workspace-ui-structure-tests-20261122` | `2a09ccf8bfdb3b26b84482b7445902f266fb1dbf` | PR ouverte | #141 ouverte | — |
| `dependabot/github_actions/gitleaks/gitleaks-action-3` | `c0599bd3a33e28d302a2e693ceed26e659ceef72` | PR fusionnée | #283 fusionnée→main | — |
| `dependabot/npm_and_yarn/server/dotenv-18.0.10` | `1c4f877862fcc22bb1de770e144fb9e6f63de75c` | PR fusionnée | #284 fusionnée→main | — |
| `docs/audit-credit-note-accounting-20261128` | `d7d32db6dfe1c39da177e1fec2b2e3166c0d4dd3` | PR fusionnée | #256 fusionnée→main | — |
| `docs/audit-daily-20261211-0907-utc` | `6afe5cd79df7028b028f855036148bf8b918840b` | PR ouverte | #351 ouverte | — |
| `docs/business-plan-samafacture-pro` | `ac07f0788ee60f1db6fc3a8a68bf4d0784b9e2a7` | PR fusionnée | #53 fusionnée→main | — |
| `docs/compliance-module-audit-plan-20261126` | `8f7ed3217fa8e448fa027604d6158a5f99a46be2` | Aucune association PR directe | — | — |
| `docs/correct-one-time-plan-billing-2026-11-16` | `43592f99b6f72cadc369b76c9489d4a831e21094` | PR fermée sans fusion | #65 fermée sans fusion | — |
| `docs/improvement-plan-20261121` | `ff2cae7bd378680ec20a9998851665a166c539c8` | PR ouverte | #114 ouverte | — |
| `docs/improvement-plan-main-20261122` | `3d51f0afb669ebdddc18c2601cd123d89c206683` | PR ouverte | #131 ouverte | — |
| `docs/subscriptions-current-state-20261117` | `e618e88c7be3178be3f9d8bd0c2229fba53b3767` | PR fermée sans fusion | #78 fermée sans fusion | — |
| `docs/technical-audit-20261211` | `08a108b8336e8fc6ad9480addf5ee2f2f02921ca` | PR ouverte | #347 ouverte | — |
| `feat/audit-ledger-consolidated-main-20261211-v2` | `8ed12e482e0b16e3a0d62479e69d01a6b02c91d2` | PR ouverte | #352 ouverte | — |
| `feat/audit-ledger-consolidated-main-20261211` | `99e8694b841229df6f03349c9e01ace6e6d794ad` | Aucune association PR directe | — | — |
| `feat/audit-ledger-credit-notes-cash-20261210` | `a8ec60c5abfebb543721b35b41d5017a5392b52e` | PR ouverte | #329 ouverte | #330 |
| `feat/audit-ledger-expenses-provider-payments-20261210` | `1e517f610d2b14cfcfecf07e09ba2ffa2cf767f2` | PR ouverte | #327 ouverte | #328 |
| `feat/audit-ledger-main-port-20261211` | `d1a090b4b51292bc288f512787332d8bb4641e8d` | PR ouverte | #349 ouverte | — |
| `feat/audit-ledger-payment-gateway-config-20261210` | `cceab113eaf7eead98afb537b2cbbd1ef9d9d2bf` | PR ouverte | #330 ouverte | #331 |
| `feat/audit-ledger-refunds-deposits-20261210` | `cf6fdb685c7ecef5a8ca8a232ec96711345bb079` | PR ouverte | #328 ouverte | #329 |
| `feat/audit-ledger-trial-lifecycle-20261210` | `0d596765db5e2ea86b1b9b085d254fc27fb43589` | PR ouverte | #331 ouverte | #339, #332 |
| `feat/compliance-alerts-investigations-lot2-20261126` | `410fb8dec9a6cf1899ef41a3ca39fcfaeb736782` | PR ouverte | #243 ouverte | #247 |
| `feat/compliance-audit-ledger-lot1-20261126` | `5bf202a141e088845b1737c7350b2c5b75bd7b10` | PR ouverte | #240 ouverte | #318, #315, #314, #301, #244, #243, #242, #241 |
| `feat/compliance-security-alerts-lot2-20261126` | `e10d562206f84975de84f16287dc5eb4ae24193b` | PR ouverte | #241 ouverte | — |
| `feat/compliance-security-alerts-lot2-stacked-20261126` | `da12ea9e2c0bfd7dc6d6d72f7ea3e67bed91aa7e` | PR ouverte | #242 ouverte | — |
| `feat/enterprise-command-center-20261117` | `ae7e0e8e59f0dfbe7ea8a7fee49b8ea375379e00` | PR fusionnée | #71 fusionnée→main | — |
| `feat/enterprise-multi-company-foundation-20261116` | `c19e12959de8895a8ecf59e4d0e3319c74e95bbe` | PR fusionnée | #60 fusionnée→main | #69, #63, #62 |
| `feat/enterprise-page-structure-2026-11-13` | `e39910166ba43eaa1852844883c5ddc649b170cf` | PR fusionnée | #13 fermée sans fusion; #12 fusionnée→main | — |
| `feat/enterprise-page-structure-v2-2026-11-13` | `745a98b586ef19f7747df9dfa1c19af97ee233d2` | PR fermée sans fusion | #14 fermée sans fusion | — |
| `feat/enterprise-pages-v2-2026-11-13` | `e9992176d76f18f9e48f7d1d98378b1d9070cb78` | PR fusionnée | #15 fusionnée→main | — |
| `feat/enterprise-workspace-ux-20261117` | `14cdd3c48c0b089bc35493bf93d4b4349c88ff1a` | PR fusionnée | #73 fusionnée→main | — |
| `feat/invoice-stock-warehouse-20261119` | `30bcfaa58ebf4960c2308390b586cb13c5adb466` | PR fusionnée | #107 fusionnée→main | — |
| `feat/invoice-template-gallery-2026-11-15` | `70d95aac18e38b1aac466f1f184f8fa536caa638` | PR fermée sans fusion | #22 fermée sans fusion | — |
| `feat/invoice-warehouse-stock-20261119` | `e9ac3c69d928be8ba3d8d6800f5e70ea84230a68` | Aucune association PR directe | — | — |
| `feat/invoice-warehouse-stock-main-20261119` | `158a9e0663d1e105ccc11ab60402041295c333a6` | Aucune association PR directe | — | — |
| `feat/mobile-config-preflight` | `23c1cf95bf459118324dfece3580ece4470b9b34` | PR fermée sans fusion | #173 fermée sans fusion | — |
| `feat/monthly-invoice-quota-v8-2026-11-15` | `f3b2690913b9897c8aa9b6a55dee08e5fc1d18aa` | PR fermée sans fusion | #30 fermée sans fusion | — |
| `feat/offline-first-20261128` | `966c0fd0767bbbb8f0b0f21798ac155d386df14f` | PR fusionnée | #264 fusionnée→main | — |
| `feat/phases-2-4-paiements-compta-achats-20261112` | `f028da5802241ccd8df687875a2ba4787a5145b6` | PR fusionnée | #7 fusionnée→main | — |
| `feat/phases-5-7-portal-international-automation-20261112` | `a3a43402f59d54be7f0c4cc1e5ac23d04f9f333b` | PR fusionnée | #8 fusionnée→main | — |
| `feat/professional-subscription-page-2026-11-15` | `cf58665a9083cb4e52dc24cce75cdb2291632d6e` | PR fermée sans fusion | #20 fermée sans fusion | — |
| `feat/saas-subscription-dry-run-runner-20261129` | `98757718ee082c603c19bdab8d00be181d44a0ce` | PR fusionnée | #274 fusionnée→main | — |
| `feat/security-alerts-audit-ledger-20261211` | `e5de1f36cd87bc5656174a61f6531f9dce8234f7` | Aucune association PR directe | — | — |
| `feat/sidebar-icon-label-navigation-20261117` | `c8bc6af9181bc124d95e361d350422f49821eea3` | PR fusionnée | #81 fusionnée→main | — |
| `feat/sunupilot-admin-control-center-20261126` | `837f4094b10c6fb7c7f4995206c181f6125d64e7` | PR fusionnée | #234 fusionnée→main | — |
| `feat/sunupilot-toolbar-polish-20261203` | `844d29b47c7208ddf8e3cdd0caf2ddf76921157e` | PR fusionnée | #293 fusionnée→main | — |
| `feat/topbar-notifications-bell-20261112` | `a36472e66f180124a699c01d10b26012e4b8b079` | PR fusionnée | #6 fusionnée→main | — |
| `feat/trial-7-days-20261204` | `007596d17d5bea0789d38529da985ee4bff6eac8` | Aucune association PR directe | — | — |
| `feat/workspace-settings-navigation-20261121` | `634543238c9eca250c622bfa54c989f018aa13de` | PR fusionnée | #129 fusionnée→main | #141 |
| `feat/5-nouveaux-modeles-facture` | `342a3e43c5b8801411892d72d04be6faa2ee7d5d` | PR fusionnée | #40 fusionnée→main | — |
| `feat/15-day-trial-entitlements-20261121` | `e3b91dc4ae459fc4fdd65b63dd440f632ccd4217` | PR ouverte | #128 ouverte | — |
| `feature/ohada-expense-account-mappings-20261122` | `6f82b82dfab5c6d4a8b0fc0a466b331a2ebab3c7` | PR fermée sans fusion | #149 fermée sans fusion | — |
| `feature/video-presentation-spark-sunupilot` | `29dd7ccc8084ce91f9c7eee975610fdd039a67f4` | PR ouverte | #118 ouverte | — |
| `fix/atomic-backup-publish-2026-11-15` | `081d931236086aca8f53eebb312540c73a9934b7` | PR fermée sans fusion | #33 fermée sans fusion | — |
| `fix/audit-ledger-hardening-lot1-20261127` | `0bde422247572da0776ad3da90f5f6a85c9333cb` | PR ouverte | #244 ouverte | #245 |
| `fix/audit-ledger-module-port-20261211` | `17d4c920e842779025ee60ea4067a89b8b652977` | PR ouverte | #348 ouverte | #350 |
| `fix/audit-ledger-public-api-recurring-20261210` | `b2f69d8e141dc06439a410f10cbba37d84055cb5` | PR ouverte | #326 ouverte | #327 |
| `fix/audit-ledger-schema-drift-monitor-20261127` | `707f0004fd29e0f77cf1135c754e901ffe3c11b4` | PR ouverte | #245 ouverte | — |
| `fix/audit-ledger-schema-v26-tests-20261211` | `492b856785bd5c4de1e5a7d136d9bcb5105b5d05` | PR ouverte | #350 ouverte | — |
| `fix/audit-ledger-unzipper-20261209` | `559108ba0828e81e847cea28a29c61c2267a4550` | PR ouverte | #315 ouverte | — |
| `fix/audit-responsive-accessibilite-pdf` | `e776f4942ef2d10a057df97dc2389ce74540f398` | PR fermée sans fusion | #290 fermée sans fusion | — |
| `fix/audit-ui-responsive-pdf-final` | `42a9751bddde9f96f8cd6172f1c0914c594f560e` | PR fusionnée | #291 fusionnée→main | — |
| `fix/bandeau-hors-ligne-20261202` | `3a0fe748d4ab613d8f585c9a9ef13c3ba13b521f` | PR fusionnée | #281 fusionnée→main | — |
| `fix/checkout-reservation-current-main-20261129` | `ddc473ad4b6b17b258afaf4b8b2c056b4412e94d` | PR fusionnée | #271 fusionnée→main | — |
| `fix/checkout-reservation-race-current-main-20261129` | `2efd4b02a2e059b624806c2dad8c2eff2416f2ff` | PR ouverte | #270 ouverte | — |
| `fix/credit-note-eligibility-clean-20261210` | `f25f25f55a01789c588a7bb7293e615c9dbf45fa` | PR fusionnée | #337 fusionnée→main | — |
| `fix/credit-note-eligibility-current-main-20261129` | `3eed1caabe6db80938337f6e6ef69fb5ddae8bb4` | PR ouverte | #268 ouverte | — |
| `fix/credit-note-eligibility-sales-team-20261210` | `93f93653895996859fd0462dbd87c74e0f73a48f` | PR ouverte | #336 ouverte | — |
| `fix/credit-note-eligible-invoice-only-20261128` | `b0bfcdc75ccd5bd82fc8be5e073495c1a72f65a6` | PR fermée sans fusion | #255 fermée sans fusion | — |
| `fix/dashboard-donut-count-20261118` | `2d4d7619350a6fe5ddc50868cb7e4d3ca5d4cb39` | PR fusionnée | #97 fusionnée→main | — |
| `fix/deps-audit-2-20261201` | `4b48c2ad007d51b753c558b94ed68cf51eeb299f` | PR fusionnée | #280 fusionnée→main | — |
| `fix/deps-audit-20261201` | `9b101183b7c0d993faa345e80abe9f1c7cb9e81a` | PR fusionnée | #277 fusionnée→main | — |
| `fix/deps-exceljs-unzipper-20261209` | `2398f168958717072df53c4c871cb2e335e03a56` | PR fusionnée | #299 fusionnée→main | #316 |
| `fix/facture-impression-a4-pagination` | `f97af0b3337a39286d584e68ce38e2a4f6235d1f` | PR fusionnée | #289 fusionnée→main | — |
| `fix/facture-qte-saut-page-20261201` | `2455b75bb280d7bb41752d95d8b03a0a40bd459e` | PR fusionnée | #279 fusionnée→main | — |
| `fix/facture-validation-dates-20261201` | `c228363b2947c6bc82a0ac42dc7d2d43f188f2c8` | PR fusionnée | #276 fusionnée→main | — |
| `fix/free-trial-seven-days-20261209` | `b0294f463c8cc48aff7bc849c0f18ad2a5ec364c` | PR ouverte | #316 ouverte | — |
| `fix/gitleaks-generated-key-fixture-20261210` | `eedf5e865c912f4fa6cb1d8e638464e8fe0e63da` | PR fusionnée | #333 fusionnée→main | — |
| `fix/idempotency-atomic-receipts-20261129` | `23e010337da97e506fb4f95fb86c3599b015d4cc` | PR fusionnée | #266 fusionnée→main | — |
| `fix/inscription-aide-formule-20261201` | `18088a01e80030bb970b292ea87265653f0d54ca` | PR fusionnée | #278 fusionnée→main | — |
| `fix/invoice-checkout-atomic-reservation-current-main-20261129` | `0643d2aaeca545310212fdb67436904d54203f0c` | PR ouverte | #269 ouverte | — |
| `fix/invoice-checkout-reservation-race-20261128` | `5a6763fc2a34100a2c37bc61c8626a6f66a644b3` | PR ouverte | #253 ouverte | — |
| `fix/invoice-delete-history-guard-20261122` | `2c7f3cbde915e19ea484236c7a76ad7008f485ae` | PR ouverte | #135 ouverte | — |
| `fix/invoice-fluid-columns-20261204` | `3f09d179c18aafb8e6a2c47590843a111863baed` | PR fusionnée | #297 fusionnée→main | — |
| `fix/invoice-footer-contact-icons-20261126` | `41e96fe0ce65fae9139fba631b499e0988d3c6e5` | PR fusionnée | #235 fusionnée→main | — |
| `fix/invoice-footer-icons-current-main-20261126` | `40ee56729d003f5f11e624fcd15a8a24a1989844` | PR fermée sans fusion | #238 fermée sans fusion | — |
| `fix/invoice-line-input-visibility-20261202` | `9b0630b489a5d19f5c223662d87d1acf4c61fa1d` | PR fusionnée | #292 fusionnée→main | — |
| `fix/invoice-stock-lock-order-20261128` | `d405794a5b3f48bcf584ce3fe5b27d64d8cf570f` | PR ouverte | #252 ouverte | — |
| `fix/invoice-vat-locale-guard-20261203` | `b243c9162692d25e6579f4960938f04ac4089d96` | PR fusionnée | #295 fusionnée→main | — |
| `fix/local-origin-cors-4000-20261125` | `adcee4cf1d371c942a8fa3cfbae9554c58a95fdf` | Aucune association PR directe | — | — |
| `fix/lot1-unzipper-audit-20261209` | `fee13cece26b651aa3508de813c4e074448cec9f` | PR fusionnée | #314 fusionnée→feat/compliance-audit-ledger-lot1-20261126 | — |
| `fix/lot1-unzipper-override-20261209` | `1b791e3fadc45349f76fc8e385c9d5932fb738e1` | PR ouverte | #318 ouverte | — |
| `fix/mobile-clients-recurring-form-20261129` | `343175df5e88d978d416bc9e336a4c6ec3932caa` | PR fusionnée | #265 fusionnée→main | — |
| `fix/mobile-create-actions-info-back-20261126` | `fc39133cc768adc431f9dd99a6dfea4418897ba3` | PR fusionnée | #237 fusionnée→main | — |
| `fix/mobile-form-page-headings-20261126` | `f1dcec84405feb9cdfa6d83092dfb0714cb4448d` | PR fusionnée | #236 fusionnée→main | — |
| `fix/mobile-invoice-pdf-print-20261128` | `ea054589b9b698e26eb8ccff470ad45bda8c02b1` | PR fusionnée | #263 fusionnée→main | — |
| `fix/pdf-pagination-extras-flow-20261117` | `2e7dd32a3eec318051d5891e8c03f6447ae2afba` | PR fermée sans fusion | #76 fermée sans fusion | — |
| `fix/pdf-worker-db-readiness-2026-11-16` | `59d341a154621ef4e15acb77a402a1a85534e969` | PR fusionnée | #50 fusionnée→main | — |
| `fix/preserve-all-backup-archives-20261209` | `5927e141a65cd24090c51abf0d68061207def65a` | Aucune association PR directe | — | — |
| `fix/preserve-backups-no-auto-prune-20261209` | `f82f2eeb2f14b549378a3f6a6e8d59840252b285` | PR fusionnée | #319 fusionnée→integration/audit-ledger-hardening-20261209 | — |
| `fix/pro-orders-tenant-currency-main-20261123` | `a2c82009a2cf66f14e82cf9fded2e08e23337f83` | PR ouverte | #182 ouverte | #183 |
| `fix/pro-workspace-status-contrast-20261122` | `b03b85f0b56638fd8a5adf707285a904683a5d0d` | PR ouverte | #139 ouverte | — |
| `fix/product-lock-public-recurring-20261210` | `8951a5c3eab0a986f3198d911de1d878c2818c00` | PR fusionnée | #325 fusionnée→integration/audit-ledger-hardening-20261209 | — |
| `fix/product-locking-public-recurring-main-20261211` | `eea303e4694c2cbc254c9801fbfc7eb4e14347ed` | PR ouverte | #344 ouverte | — |
| `fix/provider-rejection-invalid-json-20261211` | `b2403105160c85fc119c425a1e9c544485757134` | PR ouverte | #346 ouverte | — |
| `fix/restore-production-guard-20261209` | `0c3e3555a30c357e29a3ad2091acaf40350d8ebd` | PR ouverte | #321 ouverte | — |
| `fix/restore-production-guard-isolated-20261209` | `6f8299b5ba99806b2626dfb57618d17ce0927ae3` | PR fusionnée | #323 fusionnée→integration/audit-ledger-hardening-20261209 | — |
| `fix/restore-production-guard-parent-20261209` | `6188e480748761bb466422a84f985f161e723347` | PR ouverte | #322 ouverte | — |
| `fix/restore-windows-mysqldump-main-20261211` | `c2f7b2f9560c85eaa44378a1763b5340a8ed6677` | PR ouverte | #343 ouverte | — |
| `fix/restore-windows-mysqldump-shell-20261209` | `df9c51facb58165600ec7a6245c917b174ee97a0` | PR fusionnée | #324 fusionnée→integration/audit-ledger-hardening-20261209 | — |
| `fix/revoke-jwt-on-logout-2026-11-15` | `a209392784175e725ef82c1e73dab3240da9d19e` | Aucune association PR directe | — | — |
| `fix/security-active-case-alert-state-20261128` | `4e62a04f6042707a9f7c04b1cbd85bbd136556b7` | PR ouverte | #249 ouverte | #250 |
| `fix/security-alert-live-login-evidence-20261128` | `dda8610bf8462ab2552bc65e0af4c9cb584a0031` | PR fusionnée | #246 fusionnée→ci/enable-stacked-pr-checks-20261128 | #248 |
| `fix/security-case-closed-alert-guard-20261128` | `79abc423bf67f7320b6c5e1fe05b97b2c0dcaeea` | PR fusionnée | #248 fusionnée→fix/security-alert-live-login-evidence-20261128 | #249 |
| `fix/security-concurrent-case-creation-20261128` | `aa74e725d134ba455fd0070081a2bfaac8fdfcff` | PR ouverte | #250 ouverte | #251 |
| `fix/security-test-tenant-isolation-20261128` | `9da7937fe3957d00f2a88deeb20ae85810d8a372` | PR ouverte | #251 ouverte | #252 |
| `fix/subscription-webhook-provider-scope-20261129` | `b4834303a90acaae571d2585618a8e2014eec38a` | PR fusionnée | #273 fusionnée→main; #272 fusionnée→main | — |
| `fix/test-checkout-reconciliation-scope-20261211` | `94f12729a96cdaba7cec1850e9baf7aef13018f6` | PR ouverte | #342 ouverte | — |
| `fix/test-import-order-company-groups-20261130` | `68246592744bd27e8f81f67da909215eb252a0a8` | PR fusionnée | #275 fusionnée→main | — |
| `fix/trial-duration-seven-days-20261209` | `0b22057feb89c841bedbdf907b81ab88257e62bb` | PR ouverte | #317 ouverte | — |
| `fix/trial-seven-days-google-332-stacked` | `c0a97b9108b4fba6e873108c8fbf3d0d1c0b49d4` | PR ouverte | #341 ouverte | — |
| `fix/trial-seven-days-google-332` | `a7bf8afcf02a5ee90eba1dc5de246d81d2af1247` | PR ouverte | #340 ouverte | — |
| `fix/trial-seven-days-parent-331` | `4f02bf6653faf1f3b5545bba2527b1f63c535783` | PR ouverte | #339 ouverte | #341 |
| `fix/visual-qr-fixture-20261121` | `df6070e367ae720a789e1c190408819e56db86cd` | PR fermée sans fusion | #122 fermée sans fusion | — |
| `fix/whatsapp-send-recipient-country-20261204` | `86d379392939e04b5f2113197f919a733c159afe` | PR fusionnée | #298 fusionnée→main | — |
| `improve/pdf-page3-balance-20261121` | `115ab9f0e2f15a90807434612edac6b49d084103` | Aucune association PR directe | — | — |
| `integration/audit-ledger-drift-monitor-20261209` | `3c3bc3f295a7ec9e8305d3ad43ef2aaa44c6f707` | PR ouverte | #305 ouverte | — |
| `integration/audit-ledger-drift-v27-20261209` | `ea81628d6257c9be632b00e9edc9ba110e4e8ec8` | PR ouverte | #306 ouverte | #307 |
| `integration/audit-ledger-drift-v28-20261209` | `4f5bee91ecd9e0b34b15beccc1364b4606f22707` | PR ouverte | #308 ouverte | #309 |
| `integration/audit-ledger-hardening-20261209` | `0641b72a8699791857fedb6eab88d7fd486cf85c` | PR ouverte | #301 ouverte | #326, #325, #324, #323, #322, #320, #319, #312, #311, #305, #302 |
| `integration/audit-ledger-watch-20261209` | `07203bb2b1ed812c657e30f9d908a8756b7f662c` | PR fusionnée | #311 fusionnée→integration/audit-ledger-hardening-20261209 | — |
| `integration/billing-concurrency-current-main-20261128` | `7a8a38b6c1fb5d9650eb66f4b00af97162ece15c` | PR fermée sans fusion | #262 fermée sans fusion | — |
| `integration/inventory-lock-order-20261209` | `c6fcc2fc86611f918f876faad0e4b94f8d3ff274` | PR fusionnée | #312 fusionnée→integration/audit-ledger-hardening-20261209 | — |
| `integration/inventory-lock-order-v29-20261209` | `fdd543814fcd34be9c31c1c7dcb3703e0ee45863` | PR ouverte | #309 ouverte | — |
| `integration/payments-credit-notes-validation-20261128` | `cd1d628fd061897020ee8de093c6715665f2c1f7` | PR fermée sans fusion | #257 fermée sans fusion | — |
| `integration/refund-tests-current-main-20261128` | `8a9daaa5517f40e608b3bce0cdb25dd9d13cd723` | PR fusionnée | #261 fusionnée→main | — |
| `integration/refund-tests-validation-20261128` | `52e51cbd9218a3058b5a4a6a0b7ed55d58998858` | PR fusionnée | #260 fusionnée→main | — |
| `integration/security-alert-guards-v27-20261209` | `0e7060976c06effe3952c9b21fea5cffd6295e47` | PR ouverte | #303 ouverte | #304 |
| `integration/security-alerts-hardening-v27-20261209` | `46c046eed91b93c1e14acc4ecb1505f684c52d1e` | PR fusionnée | #313 fusionnée→integration/security-alerts-lot2-v27-20261209 | — |
| `integration/security-alerts-lot2-v27-20261209` | `b89f67b6628d853d43cb5912fdf9fd67a4d94b6a` | PR fusionnée | #302 fusionnée→integration/audit-ledger-hardening-20261209 | #313, #310, #308, #306, #303 |
| `integration/stacked-security-stock-audit-verify-20261209` | `da22dd334ea1d2cc689d75385c21b33533ee87d8` | PR ouverte | #320 ouverte | #321 |
| `integration/stock-lock-order-20261209` | `fd06842e1fd020341e64dea806cd1058ed5734e4` | PR ouverte | #310 ouverte | — |
| `integration/stock-lock-order-after-audit-v27-20261209` | `2990a792a2c006437a46ed615bf2f871c2d771b2` | PR ouverte | #307 ouverte | — |
| `integration/stock-lock-order-v27-20261209` | `a5403b9b67adbd7e40f3bac39f60bd843216ffec` | PR ouverte | #304 ouverte | — |
| `integration-audit-merge-20261123` | `44c928f49159b6ccad7d3599e7bb98407ae2686d` | Aucune association PR directe | — | — |
| `main` | `59a4a383c2717dec488174dd0fb2f9bed2da8651` | Base de PR uniquement | — | #352, #351, #349, #348, #347, #346, #345, #344, #343, #342, #338, #337, #335, #334, #333, #317, #300, #299, #298, #297, #296, #295, #294, #293, #292, #291, #290, #289, #288, #287, #286, #285, #284, #283, #282, #281, #280, #279, #278, #277, #276, #275, #274, #273, #272, #271, #270, #269, #268, #267, #266, #265, #264, #263, #262, #261, #260, #259, #258, #257, #256, #255, #254, #253, #240, #239, #238, #237, #236, #235, #234, #233, #232, #231, #230, #229, #228, #227, #226, #225, #224, #223, #222, #221, #220, #218, #217, #216, #215, #214, #213, #212, #211, #210, #209, #208, #207, #206, #205, #204, #203, #202, #201, #200, #199, #198, #197, #196, #195, #194, #193, #192, #191, #190, #189, #188, #187, #186, #185, #184, #182, #181, #180, #179, #177, #176, #175, #174, #173, #172, #171, #170, #169, #168, #167, #166, #165, #164, #163, #162, #161, #160, #159, #158, #157, #156, #155, #154, #153, #152, #151, #150, #149, #148, #147, #146, #142, #140, #139, #138, #137, #136, #135, #134, #132, #131, #130, #129, #128, #127, #126, #125, #123, #121, #118, #117, #116, #115, #114, #112, #111, #110, #109, #108, #107, #106, #105, #104, #103, #102, #101, #100, #99, #98, #97, #96, #95, #94, #93, #92, #91, #90, #89, #88, #87, #86, #84, #83, #82, #81, #80, #79, #78, #77, #76, #75, #74, #73, #72, #71, #68, #67, #65, #64, #60, #59, #57, #56, #55, #54, #53, #52, #51, #50, #49, #48, #47, #46, #45, #44, #43, #42, #41, #40, #39, #38, #37, #36, #35, #34, #33, #32, #31, #30, #29, #28, #27, #26, #25, #24, #23, #22, #21, #20, #19, #18, #17, #16, #15, #14, #13, #12, #11, #10, #9, #8, #7, #6, #5, #4, #3, #2, #1 |
| `rebase/pr110-main-20261121-run1` | `ca1d1abdc9c6deef1a6dce9c36f27d0a2486df58` | Aucune association PR directe | — | — |
| `rebrand/optigest` | `3f70466d0b6bc1ab41f082e31324d5702bd39966` | PR ouverte | #99 ouverte | — |
| `refactor/professional-routes-clean-pr-20261210` | `e23cc926becd74e74bf1ce819df8daf72c5c37ab` | PR fusionnée | #334 fusionnée→main | #336 |
| `refactor/professionnel-domain-modules-current-main-20261129` | `f06ea6b604d39858c0404c2114c461d46f7ad40a` | PR ouverte | #267 ouverte | — |
| `refactor/routes-split-v2` | `50f30173aeba0e78bbbcfb8dcbda44d9a691e793` | Aucune association PR directe | — | — |
| `refactor/split-professionnel-20261126` | `03015ca2ead646a04ed360bf4e9ae7ea648b0f35` | PR fermée sans fusion | #233 fermée sans fusion | — |
| `replay/audit-ledger-v26-main-20261211` | `59a4a383c2717dec488174dd0fb2f9bed2da8651` | Aucune association PR directe | — | — |
| `test/accessibility-dark-keyboard-20261118` | `86aeeb6f4be28ad4d76622e3a26ac0304326dc73` | PR fermée sans fusion | #102 fermée sans fusion | — |
| `test/accessibility-dark-keyboard-rebased-20261120` | `722b5bfce06704a645dbe27b1516333e980dd920` | PR ouverte | #110 ouverte | — |
| `test/checkout-provider-rejection-classification-20261211` | `072d214edf06939b4b8cbe9f1eb56b77c2e2a073` | PR ouverte | #345 ouverte | — |
| `test/free-trial-expiry-session-guard-20261122` | `c61c440c5f1296d941795b5943e6f072b01222a4` | PR ouverte | #153 ouverte | — |
| `test/free-trial-first-request-clean-20261210` | `c379c0471e84aa88eece06383b929b58c9854a89` | PR fusionnée | #338 fusionnée→main | — |
| `test/inventory-resync-lock-scope-20261209` | `fe4f8b8c0541a71f880422420d6708df208407a4` | Aucune association PR directe | — | — |
| `test/invoice-concurrent-settlement-20261128` | `10531e1522a38d8f840c8b83bea47199f73f4d75` | PR ouverte | #254 ouverte | — |
| `test/refund-accounting-integrity-20261128` | `5c2d9550f814c33e77e3846a788060de0a755460` | PR fusionnée | #259 fusionnée→main | — |
| `test/refund-request-concurrency-20261128` | `79fe472e4eb0ba1af7e1863d1efaec64f721a122` | PR ouverte | #258 ouverte | — |
| `test/sunupilot-topbar-mobile-touch-20261203` | `f0599e8fd256ea19f81b85752b3a662d976d2658` | PR fusionnée | #294 fusionnée→main | — |
| `test/trial-audit-google-concurrency-20261210` | `2d2008c1e997ddc7f54ffa3433d88d54b252d740` | PR ouverte | #332 ouverte | #340 |
| `tooling/local-docker-test-bundle-20261112` | `b88eeebb659dc119848094f8ddc6d9894a3be569` | PR fermée sans fusion | #9 fermée sans fusion | — |
| `ui/facturation-icones-harmonisees-20261202` | `97309b779e29aa83db6f80133db302df3f9cc077` | PR fusionnée | #282 fusionnée→main | — |
| `ux/dashboard-mobile-module-rail-20261122` | `53eadfe851b4ee3faf7122d485299025ea300808` | PR fusionnée | #161 fusionnée→main | — |
| `ux/settings-company-fields-grid-main-20261123-run23` | `4193892a55880c44045aba7be22f68eae34a53d1` | PR ouverte | #211 ouverte | — |
| `verify/lot1-with-deps-20261209` | `669ac95e7d1bb9dca7931a472e595db93ded4ef5` | PR ouverte | #300 ouverte | — |
| `work/245` | `707f0004fd29e0f77cf1135c754e901ffe3c11b4` | Aucune association PR directe | — | — |

## Précautions opérationnelles

- Aucun HEAD n'a été réécrit, aucune branche supprimée et aucune PR fermée.
- Avant toute correction d'une branche empilée, comparer son HEAD et son `base.ref` actuel.
- Avant toute action de nettoyage, rechercher les références GitHub, les workflows et les dépôts d'artefacts associés.
- Les chiffres et SHA ci-dessus sont figés au moment du snapshot ; refaire l'inventaire avant toute décision ultérieure.
