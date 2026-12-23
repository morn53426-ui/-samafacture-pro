'use strict';

// Résout une route API depuis un site web same-origin ou une WebView Capacitor.
// Le build mobile définit SAMAFACTURE_API_URL avant ce script ; le web utilise /api.
(function exposeSunupilotApiUrl(root) {
  root.sunupilotApiUrl = function sunupilotApiUrl(path) {
    const base = String(root.SAMAFACTURE_API_URL || '/api').replace(/\/+$/, '');
    const rawPath = String(path == null ? '' : path);
    const relativePath = rawPath.replace(/^\/+/, '');

    if (!relativePath || /^(?:[a-z][a-z\d+.-]*:)?\/\//i.test(rawPath)) {
      throw new TypeError('Une route API relative est requise.');
    }

    return base + '/' + relativePath;
  };
})(window);
