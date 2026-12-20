  requireAuthPage();
  renderSidebar('finances');

  const OBJECTIF_STORAGE_KEY = 'samafacture_objectif_mensuel';

  function financeLocalDateParts() {
    const user = Api.currentUser() || {};
    const timezone = user.fuseau_horaire || 'Africa/Dakar';
    let parts;
    try {
      parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(new Date());
    } catch (error) {
      parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(new Date());
    }
    const values = Object.fromEntries(parts.map(part => [part.type, part.value]));
    return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
  }

  async function loadFinances() {
    // Réutilise les deux endpoints existants : /dashboard (écarts enregistrés et évolution des ventes facturées)
    // et /rapports/comptabilite (écart des paiements enregistrés et dépenses sur le mois en cours).
    const today = financeLocalDateParts();
    const now = new Date(today.year, today.month - 1, today.day);
    const debutMois = today.year + '-' + String(today.month).padStart(2, '0') + '-01';
    const dateDuJour = today.year + '-' + String(today.month).padStart(2, '0') + '-' + String(today.day).padStart(2, '0');

    const [dash, compta] = await Promise.all([
      Api.get('/dashboard'),
      Api.get('/rapports/comptabilite?from=' + debutMois + '&to=' + dateDuJour)
    ]);

    document.getElementById('stat-ecart-cumule').textContent = formatMontant(dash.tresorerie);
    document.getElementById('stat-ecart-mois').textContent = formatMontant(compta.benefice);

    document.querySelectorAll('#stats-grid .card-skeleton').forEach(c => c.classList.remove('card-skeleton'));

    renderPrevision(dash.evolution_mensuelle || [], now);
    renderObjectif(compta.recettes || 0);
  }

  function financeMonthSeries(evolution, referenceDate) {
    const byMonth = new Map(evolution.map(row => [row.mois, Number(row.total) || 0]));
    const monthStart = new Date(Date.UTC(referenceDate.getFullYear(), referenceDate.getMonth(), 1));
    return Array.from({ length: 6 }, (_, index) => {
      const date = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth() - 5 + index, 1));
      const key = date.getUTCFullYear() + '-' + String(date.getUTCMonth() + 1).padStart(2, '0');
      return { mois: key, total: byMonth.get(key) || 0 };
    });
  }

  function renderPrevision(evolution, referenceDate) {
    const series = financeMonthSeries(evolution, referenceDate);
    const totals = series.map(month => month.total);
    const dernierMois = totals.slice(-3);
    const moyenne = dernierMois.reduce((a, b) => a + b, 0) / 3;

    document.getElementById('stat-prevision').textContent = formatMontant(moyenne);

    const labels = series.map(month => month.mois);
    const values = totals.slice();
    // Ajoute un point de prévision à la suite des données réelles
    const previsionLabel = 'Estimation';
    labels.push(previsionLabel);
    values.push(moyenne);

    renderChart(labels, values, previsionLabel);
  }

  let chart;
  let lastChartData = null;

  function financeThemeColor(token, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;
  }

  async function renderChart(labels, values, previsionLabel) {
    lastChartData = { labels: labels.slice(), values: values.slice(), previsionLabel };
    await window.chartReady;
    const ctx = document.getElementById('chart-finances');
    if (chart) chart.destroy();
    const inkSoft = financeThemeColor('--ink-soft', '#655E55');
    const line = financeThemeColor('--line', '#E6DED2');
    const salesColor = financeThemeColor('--workspace-blue', financeThemeColor('--emerald', '#087A57'));
    const forecastColor = financeThemeColor('--gold', '#96713E');
    const surface = financeThemeColor('--paper', '#FFFEFC');
    const text = financeThemeColor('--ink', '#24211D');
    chart = new Chart(ctx, {
      type: 'bar',
      data: {
        labels: labels.length ? labels : ['—'],
        datasets: [{
          label: 'Ventes TTC facturées',
          data: values.length ? values : [0],
          backgroundColor: labels.map(l => l === previsionLabel ? forecastColor : salesColor),
          borderRadius: 6,
          maxBarThickness: 44
        }]
      },
      options: {
        responsive: true,
        animation: false,
        transitions: {
          active: { animation: { duration: 0 } },
          resize: { animation: { duration: 0 } },
          show: { animations: { colors: { duration: 0 }, x: { duration: 0 }, y: { duration: 0 } } },
          hide: { animations: { colors: { duration: 0 }, x: { duration: 0 }, y: { duration: 0 } } }
        },
        plugins: {
          legend: { display: false },
          tooltip: { backgroundColor: surface, titleColor: text, bodyColor: text, borderColor: line, borderWidth: 1 }
        },
        scales: {
          y: { beginAtZero: true, grid: { color: line }, ticks: { color: inkSoft } },
          x: { grid: { display: false }, ticks: { color: inkSoft } }
        }
      }
    });
  }

  document.addEventListener('sf:theme-change', () => {
    if (lastChartData) {
      renderChart(lastChartData.labels, lastChartData.values, lastChartData.previsionLabel)
        .catch(error => showFatalError(error.message));
    }
  });

  function renderObjectif(recettesMoisEnCours) {
    const devise = (Api.currentUser() && Api.currentUser().devise) || 'FCFA';
    document.getElementById('objectif-devise').textContent = devise;

    lastRecettes = recettesMoisEnCours;
    const saved = Number(localStorage.getItem(OBJECTIF_STORAGE_KEY) || 0);
    document.getElementById('objectif-input').value = saved || '';
    updateObjectifDisplay(saved, recettesMoisEnCours);
  }

  function updateObjectifDisplay(objectif, recettesMoisEnCours) {
    document.getElementById('stat-objectif').textContent = objectif ? formatMontant(objectif) : '—';
    const pct = objectif > 0 ? Math.min(100, Math.round((recettesMoisEnCours / objectif) * 100)) : 0;
    document.getElementById('objectif-progress-label').textContent = pct + ' %';
    document.getElementById('objectif-progress-bar').style.width = pct + '%';
    document.getElementById('objectif-detail').textContent = objectif
      ? `${formatMontant(recettesMoisEnCours)} de paiements enregistrés sur ${formatMontant(objectif)} visés ce mois-ci.`
      : `Aucun objectif défini pour l'instant.`;
  }

  let lastRecettes = 0;
  function saveObjectif() {
    const val = Number(document.getElementById('objectif-input').value || 0);
    if (val < 0) { alert('L\'objectif ne peut pas être négatif.'); return; }
    localStorage.setItem(OBJECTIF_STORAGE_KEY, String(val));
    updateObjectifDisplay(val, lastRecettes);
  }

  loadFinances().catch(err => showFatalError(err.message));
