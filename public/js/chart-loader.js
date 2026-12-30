// Charge Chart.js depuis la copie hébergée avec l'application (aucun CDN). Expose la
// promesse `window.chartReady` que les pages attendent avant de créer un graphique.
window.chartReady = new Promise((resolve, reject) => {
  const script = document.createElement('script');
  script.src = 'js/vendor/chart.umd.min.js';
  script.onload = () => resolve();
  script.onerror = () => {
    console.error("Chart.js n'a pas pu être chargé.");
    reject(new Error("Les graphiques n'ont pas pu être chargés."));
  };
  document.head.appendChild(script);
});
// Évite un rejet non géré sur les pages qui n'attendent pas les graphiques.
window.chartReady.catch(() => {});
