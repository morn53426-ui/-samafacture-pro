    // Page autonome : elle ne charge ni style.css ni theme.js pour rester disponible
    // hors connexion. On applique seulement le thème mémorisé avant le premier rendu.
    try {
      const theme = localStorage.getItem('sf_theme');
      if (theme === 'light' || theme === 'dark') document.documentElement.setAttribute('data-theme', theme);
    } catch (_) {}
