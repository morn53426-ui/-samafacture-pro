/*
 * Panneau « Mode hors ligne et stockage » de parametres.html.
 * Lit uniquement les API publiques de Offline (api.js) et met à jour le DOM avec
 * textContent : aucune donnée utilisateur n'est injectée en HTML.
 */
(function () {
  'use strict';

  const STATUS_LABELS = {
    idle: 'Pas encore lancé',
    pending: 'En attente',
    partial: 'Partiel',
    complete: 'Terminé',
    'storage-full': 'Stockage plein',
    canceled: 'Annulé',
    ignored: 'Ignoré'
  };

  const UNITES = ['o', 'Ko', 'Mo', 'Go', 'To'];

  function formatBytes(value) {
    if (value === null || value === undefined || value === '') return 'non disponible';
    const nombre = Number(value);
    if (!Number.isFinite(nombre) || nombre < 0) return 'non disponible';
    if (nombre < 1024) return Math.round(nombre).toLocaleString('fr-FR') + ' o';
    let taille = nombre;
    let unite = 0;
    while (taille >= 1024 && unite < UNITES.length - 1) {
      taille /= 1024;
      unite += 1;
    }
    return taille.toLocaleString('fr-FR', { maximumFractionDigits: 1 }) + ' ' + UNITES[unite];
  }

  function formatDateTime(value) {
    const stamp = Number(value);
    if (!Number.isFinite(stamp) || stamp <= 0) return 'Jamais';
    try {
      return new Date(stamp).toLocaleString('fr-FR', {
        day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });
    } catch (_) {
      return 'date indisponible';
    }
  }

  function statusLabel(status) {
    const key = status === null || status === undefined ? '' : String(status);
    return STATUS_LABELS[key] || 'Inconnu';
  }

  function setText(id, text) {
    const element = typeof document !== 'undefined' ? document.getElementById(id) : null;
    if (element) element.textContent = text;
  }

  function pluralize(count, singular, plural) {
    const valeur = Math.max(0, Number(count) || 0);
    return valeur.toLocaleString('fr-FR') + ' ' + (valeur > 1 ? plural : singular);
  }

  function renderStats(stats, prefetch) {
    const available = Boolean(stats && stats.available);
    setText('offline-storage-availability', available ? 'Disponible' : 'Non disponible');
    if (!available) {
      setText('offline-storage-usage', 'non disponible');
      setText('offline-storage-quota', 'non disponible');
      setText('offline-storage-reads', 'non disponible');
      setText('offline-storage-queue', 'non disponible');
    } else {
      setText('offline-storage-usage', formatBytes(stats.usage));
      setText('offline-storage-quota', stats.quota === null || stats.quota === undefined
        ? 'non disponible'
        : formatBytes(stats.quota));
      setText('offline-storage-reads', pluralize(stats.readCount, 'copie', 'copies') + ' · ' + formatBytes(stats.readBytes));
      setText('offline-storage-queue', pluralize(stats.queuePending, 'en attente', 'en attente')
        + ' · ' + pluralize(stats.queueFailed, 'refusée', 'refusées'));
    }

    const lastPrefetchAt = stats && Number(stats.lastPrefetchAt) > 0 ? Number(stats.lastPrefetchAt) : 0;
    const prefetchStatus = prefetch && prefetch.status ? statusLabel(prefetch.status) : '';
    let lastPrefetchText = lastPrefetchAt ? formatDateTime(lastPrefetchAt) : 'Jamais';
    if (prefetchStatus) lastPrefetchText += ' · ' + prefetchStatus;
    setText('offline-storage-last-prefetch', lastPrefetchText);

    const list = typeof document !== 'undefined' ? document.getElementById('offline-prefetch-companies') : null;
    const empty = typeof document !== 'undefined' ? document.getElementById('offline-prefetch-empty') : null;
    if (!list) return;
    list.textContent = '';
    const targets = prefetch && Array.isArray(prefetch.targets) ? prefetch.targets : [];
    const companies = prefetch && prefetch.companies && typeof prefetch.companies === 'object'
      ? prefetch.companies
      : {};
    if (!targets.length) {
      if (empty) {
        empty.textContent = available
          ? 'Aucun préchargement enregistré pour ce compte.'
          : 'Préchargement non disponible sur cet appareil.';
        empty.hidden = false;
      }
      return;
    }
    if (empty) empty.hidden = true;
    targets.forEach((target) => {
      if (!target || typeof target !== 'object') return;
      const id = target.id === null || target.id === undefined ? '' : String(target.id);
      const summary = companies[id] && typeof companies[id] === 'object' ? companies[id] : {};
      const nom = target.nom ? String(target.nom) : (id ? 'Entreprise ' + id : 'Mon espace personnel');
      const statut = statusLabel(summary.status || 'pending');
      const date = Number(summary.lastAt) > 0 ? ' · ' + formatDateTime(summary.lastAt) : '';
      const item = document.createElement('li');
      item.className = 'offline-settings-company';
      item.textContent = nom + ' — ' + statut + date;
      list.appendChild(item);
    });
  }

  let busy = false;

  function setStatus(message) {
    setText('offline-settings-status', message);
  }

  function setButtonsDisabled(disabled) {
    const refresh = document.getElementById('offline-settings-refresh');
    const purge = document.getElementById('offline-settings-purge');
    if (refresh) refresh.disabled = disabled;
    if (purge) purge.disabled = disabled;
  }

  async function refresh() {
    if (busy) return;
    busy = true;
    setButtonsDisabled(true);
    setStatus('Actualisation des statistiques…');
    try {
      const hasOffline = typeof Offline !== 'undefined' && Offline && typeof Offline === 'object';
      const stats = hasOffline && typeof Offline.getStorageStats === 'function'
        ? await Offline.getStorageStats()
        : null;
      const prefetch = hasOffline && typeof Offline.getPrefetchState === 'function'
        ? await Offline.getPrefetchState()
        : null;
      renderStats(stats, prefetch);
      setStatus(stats && stats.available
        ? 'Statistiques actualisées.'
        : 'Stockage local non disponible sur cet appareil.');
    } catch (_) {
      renderStats(null, null);
      setStatus('Statistiques locales indisponibles pour le moment.');
    } finally {
      busy = false;
      setButtonsDisabled(false);
    }
  }

  async function purgeReadCache() {
    if (busy) return;
    const message = 'Purger les copies de lecture hors ligne de ce compte ? '
      + 'Les saisies en attente et les autres comptes ne seront pas touchés.';
    if (typeof window.confirm === 'function' && !window.confirm(message)) return;
    if (typeof Offline === 'undefined' || !Offline || typeof Offline.clearReadCacheFor !== 'function') {
      setStatus('Purger les copies de lecture est indisponible pour le moment.');
      return;
    }
    busy = true;
    setButtonsDisabled(true);
    setStatus('Purge des copies de lecture…');
    try {
      // Purge ciblée : seules les copies de lecture du compte courant sont retirées.
      // La file d'attente, les correspondances d'identifiants et les autres comptes restent intacts.
      const removed = await Offline.clearReadCacheFor();
      busy = false;
      await refresh();
      if (typeof removed === 'number' && removed > 0) {
        setStatus(pluralize(removed, 'copie de lecture supprimée.', 'copies de lecture supprimées.'));
      } else if (removed === 0) {
        setStatus('Aucune copie de lecture à purger.');
      } else {
        setStatus('Copies de lecture purgées.');
      }
    } catch (_) {
      setStatus('La purge des copies de lecture n’a pas pu être terminée.');
      busy = false;
      setButtonsDisabled(false);
    }
  }

  function init() {
    const panel = document.getElementById('offline-settings-panel');
    if (!panel) return;
    document.getElementById('offline-settings-refresh')?.addEventListener('click', () => { refresh(); });
    document.getElementById('offline-settings-purge')?.addEventListener('click', () => { purgeReadCache(); });
    refresh();
  }

  const api = {
    formatBytes,
    formatDateTime,
    statusLabel,
    renderStats,
    refresh,
    purgeReadCache,
    init
  };

  if (typeof window !== 'undefined') window.OfflineSettings = api;

  if (typeof document !== 'undefined') {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
    else Promise.resolve().then(init);
  }
})();
