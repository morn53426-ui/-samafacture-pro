(function (root) {
  'use strict';

  function normaliserTelephoneWhatsApp(telephone, paysCode) {
    const raw = String(telephone || '').trim();
    const prefixeInternational = raw.startsWith('+') || raw.startsWith('00');
    let digits = raw.replace(/\D/g, '');
    if (digits.startsWith('00')) digits = digits.slice(2);
    // Seul un numéro local sénégalais de neuf chiffres peut être préfixé automatiquement.
    // Pour les autres pays, un numéro international (+... ou 00...) doit être saisi explicitement.
    if (digits.length === 9 && !prefixeInternational) {
      if (String(paysCode || '').toUpperCase() !== 'SN') return '';
      digits = '221' + digits;
    }
    return digits.length >= 8 && digits.length <= 15 ? digits : '';
  }

  function construireLienWhatsApp(documentData, options) {
    const doc = documentData || {};
    const opts = options || {};
    const id = String(doc.id || '');
    if (!/^\d+$/.test(id)) throw new Error('Document invalide pour le partage.');
    // Le lien partagé est un lien privé émis par le serveur (jeton dédié, expirable, révocable).
    // Le code court du QR code ne doit jamais être réutilisé pour la consultation détaillée.
    let consultationUrl;
    try {
      consultationUrl = new URL(String(opts.consultationUrl || ''));
    } catch (_) {
      throw new Error('Lien sécurisé indisponible. Ouvrez le document puis réessayez.');
    }
    if (!/^[a-f0-9]{64}$/i.test(consultationUrl.searchParams.get('code') || '')) {
      throw new Error('Lien sécurisé indisponible. Ouvrez le document puis réessayez.');
    }

    const typeLabel = doc.type === 'devis' ? 'devis' : 'facture';
    const client = String(doc.client_nom || '').trim();
    const entreprise = String(opts.entreprise || '').trim();
    const numero = String(doc.numero || '').trim();
    const montant = Number(doc.total || 0).toLocaleString('fr-FR', { maximumFractionDigits: 2 });
    const devise = String(doc.devise || 'FCFA').trim();
    const introduction = entreprise
      ? entreprise + ' vous transmet votre ' + typeLabel + (numero ? ' ' + numero : '') + '.'
      : 'Veuillez trouver votre ' + typeLabel + (numero ? ' ' + numero : '') + '.';
    const message = [
      client ? 'Bonjour ' + client + ',' : 'Bonjour,',
      '',
      introduction,
      'Montant : ' + montant + ' ' + devise + '.',
      '',
      'Consulter le document et l’imprimer ou l’enregistrer en PDF :',
      consultationUrl.toString(),
      '',
      'Merci pour votre confiance.'
    ].join('\n');

    // Un champ WhatsApp renseigné mais mal formaté ne doit pas empêcher l'usage
    // du téléphone principal, dès lors que celui-ci est un numéro exploitable.
    const telephone = [
      doc.client_whatsapp,
      doc.client_telephone
    ].map(value => normaliserTelephoneWhatsApp(value, doc.client_pays_code)).find(Boolean) || '';
    const destination = telephone ? 'https://wa.me/' + telephone : 'https://wa.me/';
    return {
      telephone,
      consultationUrl: consultationUrl.toString(),
      message,
      whatsappUrl: destination + '?text=' + encodeURIComponent(message)
    };
  }

  async function partagerDocumentWhatsApp(documentData) {
    let popup = null;
    try {
      let doc = documentData;
      if (!doc || !doc.id) throw new Error('Document introuvable.');

      // Ouvrir la fenêtre pendant le clic évite son blocage par le navigateur,
      // le temps que le serveur émette le lien privé.
      popup = root.open('about:blank', '_blank');
      const access = await root.Api.post('/factures/' + encodeURIComponent(doc.id) + '/acces-public', {});
      if (!access || !access.url) throw new Error('Impossible de préparer le lien sécurisé.');
      if (!doc.client_telephone || !doc.client_nom) {
        const detail = await root.Api.get('/factures/' + encodeURIComponent(doc.id));
        if (detail && detail.facture) {
          doc = Object.assign({}, doc, {
            client_telephone: doc.client_telephone || detail.facture.client_telephone || '',
            client_nom: doc.client_nom || detail.facture.client_nom || ''
          });
        }
      }

      const user = root.Api && typeof root.Api.currentUser === 'function' ? root.Api.currentUser() || {} : {};
      const share = construireLienWhatsApp(doc, {
        baseUrl: root.location.href,
        consultationUrl: access.url,
        entreprise: user.entreprise_nom || user.nom || ''
      });

      if (popup && !popup.closed) {
        popup.location.href = share.whatsappUrl;
      } else {
        const opened = root.open(share.whatsappUrl, '_blank');
        if (!opened) root.location.href = share.whatsappUrl;
        else opened.opener = null;
      }
    } catch (err) {
      if (popup && !popup.closed) popup.close();
      root.alert(err.message || 'Impossible de préparer le partage WhatsApp.');
    }
  }

  const api = { normaliserTelephoneWhatsApp, construireLienWhatsApp, partagerDocumentWhatsApp };
  root.SamaWhatsApp = api;
  root.partagerDocumentWhatsApp = partagerDocumentWhatsApp;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
