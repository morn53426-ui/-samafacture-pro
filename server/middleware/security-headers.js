'use strict';

// En-têtes de sécurité HTTP (équivalent minimal de "helmet", sans dépendance
// supplémentaire) : empêche le MIME-sniffing, le clickjacking (chargement de l'app dans
// une <iframe> tierce), désactive certaines API navigateur sensibles, et force HTTPS en
// production. Aucune fonctionnalité n'est modifiée — uniquement des en-têtes de réponse.
function createSecurityHeaders({ env = process.env.NODE_ENV } = {}) {
  const enProduction = env === 'production';

  return function securityHeaders(req, res, next) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'geolocation=(), microphone=(), camera=()');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-site');
    res.setHeader('X-DNS-Prefetch-Control', 'off');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');

    const requestPath = req.path || '';

    // Les réponses d'API contiennent des données métier, des jetons dans le corps JSON
    // d'authentification (compatibilité mobile) ou des cookies de session : elles ne
    // doivent jamais être conservées par un navigateur, un proxy ou un cache disque.
    if (requestPath === '/api' || requestPath.startsWith('/api/')) {
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Pragma', 'no-cache');
    }

    // Content-Security-Policy — voir AUDIT_PRODUCTION.md §2.4 et SECURITY_REPORT.md pour le détail
    // des choix ci-dessous. Autorise explicitement les 3 origines externes réellement chargées par
    // le frontend (Google Identity, et les deux CDN de secours de public/js/chart-loader.js pour
    // Chart.js) — tout le reste est bloqué par défaut (default-src 'self').
    //
    // 'unsafe-inline' reste nécessaire pour style-src tant que les générateurs JS
    // produisent des attributs style="...". Le budget explicite jsStyleAttrs
    // (server/tests/csp-no-inline-style.test.js) borne cette dette et son retrait est
    // prévu en phase 5 de docs/PLAN_P0_4_REDUCTION_STYLES_INLINE.md, après migration
    // des phases 3-4 et recette visuelle/PDF : sans cette exception, le navigateur
    // ignorerait ces styles et l'interface serait dégradée.
    // Les scripts inline ont été externalisés dans public/js/pages/*.js et les
    // attributs onclick="..."/onchange="..." remplacés par des attributs data-sf-*
    // traités par public/js/ui-actions.js : script-src n'a plus besoin d'un
    // 'unsafe-inline' et script-src-attr 'none' interdit explicitement les
    // gestionnaires d'événements inline.
    // Test de non-régression : server/tests/csp-no-inline.test.js.
    //
    // Exclue de /api/docs : swagger-ui-express charge ses propres assets d'une façon qui n'a pas pu
    // être vérifiée dans cet environnement (pas de navigateur) — outil de documentation interne,
    // pas de risque à le laisser hors de cette politique plutôt que de deviner et casser la page.
    if (!requestPath.startsWith('/api/docs')) {
      res.setHeader('Content-Security-Policy', [
        "default-src 'self'",
        "script-src 'self' https://accounts.google.com https://cdnjs.cloudflare.com https://cdn.jsdelivr.net",
        "script-src-attr 'none'",
        "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
        "img-src 'self' data: https:",
        "font-src 'self' data: https://fonts.gstatic.com",
        // cdnjs.cloudflare.com est ajouté ici (en plus de script-src) car le navigateur récupère
        // le sourcemap (.js.map) de socket.io.min.js via une requête soumise à connect-src, pas
        // script-src — sans cette origine, DevTools loggue une erreur CSP bloquant ce fichier
        // (inoffensif fonctionnellement, mais source de faux positifs lors d'un audit console).
        "connect-src 'self' https://accounts.google.com https://cdnjs.cloudflare.com",
        "frame-src https://accounts.google.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'"
      ].join('; '));
    }

    if (enProduction) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    next();
  };
}

module.exports = { createSecurityHeaders };
