(function () {
  'use strict';

  function montantRestant(facture) {
    if (facture.solde_restant !== undefined && facture.solde_restant !== null) {
      return Math.max(0, Number(facture.solde_restant) || 0);
    }
    return Math.max(0, Number(facture.total || 0) - Number(facture.montant_paye || 0));
  }

  function statutReglementBadge(facture) {
    if (facture.etat_reglement === 'soldee_par_avoir') return '<span class="badge badge-payee">Soldée par avoir</span>';
    if (facture.etat_reglement === 'credit_client') return '<span class="badge badge-attente">Crédit client</span>';
    if (facture.etat_reglement === 'soldee' && Number(facture.montant_avoirs_valides || 0) > 0) {
      return '<span class="badge badge-payee">Soldée avec avoir</span>';
    }
    if (facture.etat_reglement === 'soldee' && facture.statut !== 'payee') return '<span class="badge badge-payee">Soldée</span>';
    if (facture.etat_reglement === 'partiellement_reglee') {
      if (facture.statut === 'en_retard' && Number(facture.solde_restant || 0) > 0) return statutBadge('en_retard');
      return '<span class="badge badge-attente">Paiement partiel</span>';
    }
    return statutBadge(facture.statut);
  }

  window.partagerFactureBilling = function (id) {
    const doc = (window.__sfBillingInvoices || []).find(item => Number(item.id) === Number(id));
    if (doc) return window.partagerDocumentWhatsApp(doc);
    return null;
  };

  window.renderBillingRows = function (factures) {
    const tbody = document.getElementById('factures-body');
    const rows = Array.isArray(factures) ? factures : [];
    window.__sfBillingInvoices = rows;

    if (!tbody) return;
    if (!rows.length) {
      tbody.innerHTML = '<tr><td colspan="8"><div class="empty-state"><div class="ic">' +
        Icon('file-text') + '</div>Aucune facture pour ce filtre.</div></td></tr>';
      return;
    }

    tbody.innerHTML = rows.map(function (f) {
      // Document créé hors ligne, pas encore enregistré par le serveur : aucune action possible
      // (consulter, encaisser, envoyer… exigent un identifiant serveur). Il est géré depuis le bandeau.
      if (f.offline_pending) {
        const provisionalNumber = f.provisionalNumber ? ' ' + f.provisionalNumber : '';
        const statusBadge = f.neverAttempted ? 'À synchroniser' : 'En attente';
        const badgeClass = f.neverAttempted ? 'badge-attente' : 'badge-attente';
        const actions = f.neverAttempted
          ? '<button type="button" class="billing-icon-action is-primary" aria-label="Modifier la facture ' + escapeHtml(f.numero || '') + '" title="Modifier""' + ' data-action="edit" data-id="' + f.id + '>' + Icon('edit-3') + ' Modifier</button>'
          : '';
        const retryHtml = f.status === 'failed'
          ? '<button type="button" class="billing-icon-action" aria-label="Réessayer l\'envoi de la facture ' + escapeHtml(f.numero || '') + '" title="Réessayer""' + ' data-action="retry" data-id="' + f.id + '>' + Icon('repeat') + ' Réessayer</button>'
          : '';
        const discardHtml = f.status === 'failed' || !f.neverAttempted
          ? '<button type="button" class="billing-icon-action" aria-label="Supprimer la facture de la file hors ligne ' + escapeHtml(f.numero || '') + '" title="Supprimer""' + ' data-action="discard" data-id="' + f.id + '>' + Icon('trash-2') + ' Supprimer</button>'
          : '';
        return '<tr class="billing-invoice-row is-offline-pending" data-offline-id="' + escapeHtml(String(f.id)) + '">' +
          '<td data-label="Référence"><span class="billing-reference">' + escapeHtml(f.numero || '') + provisionalNumber + '</span></td>' +
          '<td data-label="Client"><span class="billing-client-name">' + escapeHtml(f.client_nom || 'Client non renseigné') + '</span></td>' +
          '<td data-label="Émission">' + formatDate(f.date_emission) + '</td>' +
          '<td data-label="Échéance">' + formatDate(f.date_echeance) + '</td>' +
          '<td data-label="Montant" class="mono billing-amount">' + formatMontant(f.total, f.devise) + '</td>' +
          '<td data-label="Reste dû" class="mono">—</td>' +
          '<td data-label="Statut"><span class="badge ' + badgeClass + '">' + statusBadge + '</span></td>' +
          '<td data-label="Actions" class="billing-actions-cell">' +
            (actions || '') +
            (retryHtml || '') +
            (discardHtml || '') +
            '<span class="billing-offline-note">Envoi dès le retour de la connexion</span>' +
          '</td></tr>';
      }
      const id = Number(f.id);
      const numero = escapeHtml(f.numero || '');
      const client = escapeHtml(f.client_nom || 'Client non renseigné');
      const restant = montantRestant(f);
      const actions = [];

      if (restant > 0) {
        actions.push(
          '<button type="button" class="billing-icon-action is-primary" aria-label="Encaisser la facture ' + numero +
          '" title="Enregistrer un règlement""' + sfClick('openPayModal', id) + '>' +
          Icon('hand-coins') + '</button>'
        );
      }

      actions.push(
        '<button type="button" class="billing-icon-action" aria-label="Consulter ou imprimer la facture ' + numero +
        '" title="Consulter / imprimer""' + sfClick('printFacture', id) + '>' +
        Icon('printer') + '</button>'
      );

      actions.push(
        '<button type="button" class="billing-icon-action" aria-label="Envoyer la facture ' + numero +
        '" title="Envoyer par email""' + sfClick('openSendModal', id, f.client_email || '', 'envoyer') + '>' +
        Icon('mail') + '</button>'
      );

      actions.push(
        '<button type="button" class="billing-icon-action is-whatsapp" aria-label="Partager la facture ' + numero + ' par WhatsApp" ' +
        'title="Partager par WhatsApp""' + sfClick('partagerFactureBilling', id) + '>' +
        Icon('message-circle') + '</button>'
      );

      if (restant > 0 && (f.statut === 'en_attente' || f.statut === 'en_retard')) {
        actions.push(
          '<button type="button" class="billing-icon-action" aria-label="Relancer la facture ' + numero +
          '" title="Envoyer une relance""' + sfClick('openSendModal', id, f.client_email || '', 'relancer') + '>' +
          Icon('refresh-cw') + '</button>'
        );
      }

      actions.push(
        '<button type="button" class="billing-icon-action" aria-label="Dupliquer la facture ' + numero +
        '" title="Dupliquer""' + sfClick('dupliquerFacture', id) + '>' +
        Icon('copy') + '</button>'
      );

      return '<tr class="billing-invoice-row row-clickable" tabindex="0" role="button" data-invoice-id="' + id +
        '" aria-label="Consulter la facture ' + numero + '"' + sfClick('printFacture', id) + sfKeydown('printFacture', id) + '>' +
        '<td data-label="Référence"><span class="billing-reference">' + numero + '</span></td>' +
        '<td data-label="Client"><span class="billing-client-name">' + client + '</span></td>' +
        '<td data-label="Émission">' + formatDate(f.date_emission) + '</td>' +
        '<td data-label="Échéance">' + formatDate(f.date_echeance) + '</td>' +
        '<td data-label="Montant" class="mono billing-amount">' + formatMontant(f.total, f.devise) + '</td>' +
        '<td data-label="Reste dû" class="mono ' + (restant > 0 ? 'billing-balance-due' : 'billing-balance-clear') + '">' +
        formatMontant(restant, f.devise) + '</td>' +
        '<td data-label="Statut">' + statutReglementBadge(f) + '</td>' +
        '<td data-label="Actions" class="billing-actions-cell" data-sf-stop="true">' +
        '<div class="billing-row-actions">' + actions.join('') + '</div></td></tr>';
    }).join('');
  };

  window.loadBillingSummary = async function () {
    const root = document.getElementById('billing-stats');
    if (!root) return;

    try {
      const stats = await Api.get('/dashboard');
      const cards = [
        {
          icon: 'wallet',
          tone: 'tone-blue',
          label: 'Chiffre d’affaires',
          value: formatMontant(stats.chiffre_affaires || 0),
          meta: 'Activité facturée'
        },
        {
          icon: 'file-check',
          tone: 'tone-green',
          label: 'Factures payées',
          value: String(stats.factures_payees && stats.factures_payees.n != null ? stats.factures_payees.n : 0),
          meta: formatMontant(stats.factures_payees && stats.factures_payees.total || 0) + ' encaissés'
        },
        {
          icon: 'clock',
          tone: 'tone-purple',
          label: 'En attente',
          value: String(stats.factures_en_attente && stats.factures_en_attente.n != null ? stats.factures_en_attente.n : 0),
          meta: formatMontant(stats.factures_en_attente && stats.factures_en_attente.total || 0) + ' en attente de règlement'
        },
        {
          icon: 'alert-triangle',
          tone: 'tone-amber',
          label: 'En retard',
          value: String(stats.factures_en_retard && stats.factures_en_retard.n != null ? stats.factures_en_retard.n : 0),
          meta: formatMontant(stats.factures_en_retard && stats.factures_en_retard.total || 0) + ' de factures échues'
        }
      ];

      root.innerHTML = cards.map(function (card) {
        return '<article class="billing-stat-card">' +
          '<span class="billing-stat-icon ' + card.tone + '">' + Icon(card.icon) + '</span>' +
          '<span class="billing-stat-label">' + card.label + '</span>' +
          '<strong class="billing-stat-value mono">' + card.value + '</strong>' +
          '<small class="billing-stat-meta">' + card.meta + '</small></article>';
      }).join('');
    } catch (err) {
      root.querySelectorAll('.billing-stat-meta').forEach(function (item) {
        item.textContent = 'Indicateur indisponible';
      });
    }
  };
})();