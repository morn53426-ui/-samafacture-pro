// Actions déclaratives sans JavaScript inline.
//
// La CSP (`script-src` sans `'unsafe-inline'`, voir server/middleware/security-headers.js)
// interdit les attributs `onclick="..."`, `onchange="..."`, etc. Ce script les remplace par
// des attributs `data-sf-*` :

//   data-sf-click="openModal"            action au clic
//   data-sf-change="setPeriode"          action au changement (select, checkbox…)
//   data-sf-input="recalc"               action à la saisie
//   data-sf-submit="submitWorkspaceSearch" action à la soumission (preventDefault appliqué)
//   data-sf-keydown="editClient"         action sur Entrée / Espace (éléments non natifs)
//   data-sf-args='[12, "$this"]'         arguments JSON ; jetons : "$this", "$event",
//                                        "$value", "$checked"
//   data-sf-stop                         borne de propagation : un clic sur cet élément ou
//                                        ses descendants n'atteint pas l'action parente
//
// Les actions sont des noms de fonctions globales ou de méthodes (ex. `SamaTheme.suivant`).
// Aucune chaîne de code n'est évaluée (pas d'eval / new Function) : la valeur de l'attribut
// doit désigner une fonction existante. Les helpers sfClick/sfChange/sfInput génèrent les
// attributs pour le HTML construit dynamiquement en JavaScript.
(function () {
  'use strict';

  // Registre explicite des actions que le balisage a le droit de déclencher. Un attribut
  // `data-sf-*` injecté dans la page (HTML non échappé) ne peut ainsi pas invoquer une fonction
  // globale arbitraire comme `Api.del` ou `Api.request`. Toute nouvelle action utilisée dans
  // le HTML doit être ajoutée ici ; tests/ui-actions-registre.test.js vérifie que chaque nom
  // utilisé dans `public/` figure dans la liste.
  const ACTIONS_AUTORISEES = new Set([
    'SamaTheme.suivant', 'actualiserConfirmationPaiement', 'actualiserGroupe', 'addFiaLigne',
    'addLigne', 'appliquerRapport', 'applyProduit', 'changePlan', 'changeTrialPlan',
    'clearWorkspaceNotifications', 'closeModal', 'closePayModal', 'closeQuoteWarehouseModal',
    'closeResetModal', 'closeSendModal', 'closeSidebar', 'confirmReset', 'confirmerFacture',
    'confirmerPaiement', 'copyPaymentLink', 'createDelivery', 'deleteClient', 'deleteDepense',
    'deleteProduit', 'deleteRecurrente', 'deleteWebhook', 'downloadDocument', 'dupliquerDevis',
    'dupliquerFacture', 'editClient', 'editDepense', 'editProduit', 'exportCsv', 'exportExcel',
    'exporterMesDonnees', 'fermerClotureModal', 'fermerMonCompte', 'fermerPaiement', 'fiaRecalc',
    'filterStatut', 'generateFacture', 'genererMaintenant', 'handleLogoUpload',
    'handleSignatureUpload', 'handleCachetUpload', 'installApp', 'loadConversation', 'loadCustomReport', 'loadForecast',
    'loadMargins', 'loadWorkspace', 'modifierRecurrente', 'openModal', 'openPayModal',
    'openResetModal', 'openSendModal', 'ouvrirClotureModal', 'partagerDevis',
    'partagerFactureBilling', 'partagerFactureCourante', 'preparerPaiement', 'printFacture',
    'recalc', 'receiveDeposit', 'removeFiaLigne', 'removeLigne', 'removeLogo', 'removeMember',
    'removeSignature', 'removeCachet', 'renvoyerVerificationEmail', 'requestRefund', 'revokeKey', 'saveObjectif',
    'seDeconnecter', 'sendMessage', 'sendReminder', 'setPeriode', 'startNewConversation',
    'submitFacture', 'submitWorkspaceSearch', 'telechargerPdf', 'testWebhook', 'toggle',
    'toggleActif', 'toggleAutomation', 'toggleDesktopSidebar', 'toggleHistoryPanel',
    'togglePersoColor', 'toggleSidebar', 'toggleWorkspaceNotifications', 'transformer',
    'updateCredit', 'updatePersoColorValue', 'updateRefund', 'useExample', 'useSuggestion',
  ]);
  const SEGMENTS_INTERDITS = new Set(['constructor', 'prototype', '__proto__']);
  Object.defineProperty(window, 'sfActionsAutorisees', {
    value: Object.freeze(Array.from(ACTIONS_AUTORISEES)), enumerable: false
  });

  const ACTIONS_SYSTEME = {
    imprimer() { window.print(); },
    fermerFenetre() { window.close(); },
    cliquerSur(id) {
      const cible = document.getElementById(String(id));
      if (cible) cible.click();
    },
    supprimerElement(id) {
      const cible = document.getElementById(String(id));
      if (cible) cible.remove();
    }
  };

  function resoudreAction(nom) {
    if (typeof nom !== 'string') return null;
    const parties = nom.trim().split('.');
    if (!parties.length || parties.some((p) => !/^[A-Za-z_$][\w$]*$/.test(p))) return null;
    if (parties.some((p) => SEGMENTS_INTERDITS.has(p))) return null;
    if (parties.length === 1 && Object.prototype.hasOwnProperty.call(ACTIONS_SYSTEME, parties[0])) {
      return { fn: ACTIONS_SYSTEME[parties[0]], owner: null };
    }
    if (!ACTIONS_AUTORISEES.has(parties.join('.'))) return null;
    let owner = null;
    let cible = window;
    for (const partie of parties) {
      if (cible == null || !(partie in cible)) return null;
      owner = cible;
      cible = cible[partie];
    }
    if (typeof cible !== 'function') return null;
    return { fn: cible, owner };
  }

  function lireArguments(element, event) {
    const brut = element.getAttribute('data-sf-args');
    if (!brut) return [];
    let args;
    try { args = JSON.parse(brut); } catch (_) { return []; }
    if (!Array.isArray(args)) args = [args];
    return args.map((valeur) => {
      if (valeur === '$this') return element;
      if (valeur === '$event') return event;
      if (valeur === '$value') return element.value;
      if (valeur === '$checked') return Boolean(element.checked);
      return valeur;
    });
  }

  function executer(element, event, attribut) {
    const nom = element.getAttribute(attribut);
    const action = resoudreAction(nom);
    if (!action) {
      console.warn('[ui-actions] Action introuvable :', nom);
      return;
    }
    try {
      const resultat = action.fn.apply(action.owner || element, lireArguments(element, event));
      if (resultat && typeof resultat.catch === 'function') {
        resultat.catch((err) => console.error('[ui-actions] Échec de l’action ' + nom + ' :', err));
      }
    } catch (err) {
      console.error('[ui-actions] Échec de l’action ' + nom + ' :', err);
    }
  }

  // Élément le plus proche portant l'attribut d'événement, borné par data-sf-stop : un clic
  // sur une cellule d'actions (data-sf-stop seule) n'active jamais la ligne parente.
  function cibleEvenement(event, attribut, avecBorne) {
    const origine = event.target;
    if (!origine || typeof origine.closest !== 'function') return null;
    const selecteur = avecBorne
      ? '[' + attribut + '], [data-sf-stop]'
      : '[' + attribut + ']';
    const cible = origine.closest(selecteur);
    if (!cible || !cible.hasAttribute(attribut)) return null;
    return cible;
  }

  document.addEventListener('click', (event) => {
    const cible = cibleEvenement(event, 'data-sf-click', true);
    if (cible) executer(cible, event, 'data-sf-click');
  });

  document.addEventListener('change', (event) => {
    const cible = cibleEvenement(event, 'data-sf-change', false);
    if (cible) executer(cible, event, 'data-sf-change');
  });

  document.addEventListener('input', (event) => {
    const cible = cibleEvenement(event, 'data-sf-input', false);
    if (cible) executer(cible, event, 'data-sf-input');
  });

  document.addEventListener('submit', (event) => {
    const cible = cibleEvenement(event, 'data-sf-submit', false);
    if (!cible) return;
    event.preventDefault();
    executer(cible, event, 'data-sf-submit');
  });

  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const cible = cibleEvenement(event, 'data-sf-keydown', false);
    if (!cible) return;
    // Une touche pressée sur un contrôle interactif enfant (bouton d'action d'une ligne,
    // lien, champ…) ne doit pas déclencher l'action portée par la ligne parente.
    const origine = event.target;
    if (origine !== cible && typeof origine.closest === 'function' &&
        origine.closest('button, a[href], input, select, textarea')) return;
    if (origine.closest('[data-sf-stop]') && !cible.closest('[data-sf-stop]')) return;
    event.preventDefault();
    executer(cible, event, 'data-sf-keydown');
  });

  function attributsAction(type, action, args) {
    const json = JSON.stringify(args || [])
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');
    return ' data-sf-' + type + '="' + String(action) + '" data-sf-args="' + json + '"';
  }

  // Helpers pour le balisage construit en JavaScript (innerHTML / concaténation).
  window.sfClick = function sfClick(action) {
    return attributsAction('click', action, Array.prototype.slice.call(arguments, 1));
  };
  window.sfChange = function sfChange(action) {
    return attributsAction('change', action, Array.prototype.slice.call(arguments, 1));
  };
  window.sfInput = function sfInput(action) {
    return attributsAction('input', action, Array.prototype.slice.call(arguments, 1));
  };
  window.sfSubmit = function sfSubmit(action) {
    return attributsAction('submit', action, Array.prototype.slice.call(arguments, 1));
  };
  window.sfKeydown = function sfKeydown(action) {
    return attributsAction('keydown', action, Array.prototype.slice.call(arguments, 1));
  };
})();
