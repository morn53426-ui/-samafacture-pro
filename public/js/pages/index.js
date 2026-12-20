  // Un visiteur déjà connecté est redirigé directement vers son tableau de bord.
  // Les visiteurs anonymes (et les moteurs de recherche) voient cette page normalement.
  Api.redirectIfAuthenticated(function () { location.replace('dashboard.html'); });

  // Animation légère : apparition des cartes au scroll. Aucune dépendance, respecte
  // prefers-reduced-motion, et se dégrade sans erreur si IntersectionObserver est absent
  // (les éléments restent visibles grâce au fallback CSS ci-dessous).
  (function () {
    var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var items = document.querySelectorAll('.lp-reveal');
    if (reduceMotion || !('IntersectionObserver' in window)) {
      items.forEach(function (el) { el.classList.add('is-visible'); });
      return;
    }
    var observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });
    items.forEach(function (el) { observer.observe(el); });
  })();
