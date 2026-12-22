  requireAuthPage();
  renderSidebar('dashboard');
  renderTopbar('Tableau de bord', "Vue d'ensemble de votre activité");
  Api.get('/admin/access').then(() => {
    const shortcut = document.getElementById('platform-admin-shortcut');
    if (shortcut) shortcut.hidden = false;
  }).catch(() => {
    // Un compte sans autorisation ne voit pas le raccourci administrateur.
  });

  let chart;
  let salesChart;
  let periode = '6m';
  let lastDashboardStats = null;

  function dashboardThemeColor(token, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;
  }

  const user = Api.currentUser() || {};
  const greetingName = String(user.prenom || user.nom || '').trim().split(/\s+/)[0];
  document.getElementById('dashboard-greeting').textContent = greetingName
    ? 'Bonjour ' + greetingName + ' 👋'
    : 'Bienvenue sur Sunupilot';

  function renderKpis(stats) {
    const value = (v) => Number(v || 0);
    // Les espaces de groupement restent visibles, mais deviennent des points
    // de retour à la ligne pour les montants longs, sans couper décimales ou devise.
    const amount = (v) => formatMontant(value(v)).replace(/([,\.\u00a0\u202f ](?=\d{3}(?:[^\d]|$)))/g, '$1<wbr>');
    document.getElementById('stats-grid').innerHTML = `
      <article class="dashboard-kpi blue">
        <div class="dashboard-kpi-top"><span class="dashboard-kpi-icon">${Icon('banknote')}</span><div class="dashboard-kpi-copy"><strong class="dashboard-kpi-value">${amount(stats.chiffre_affaires)}</strong><span class="dashboard-kpi-label">Encaissements cumulés</span></div></div>
        <span class="dashboard-kpi-note">Encaissements cumulés enregistrés</span>
      </article>
      <article class="dashboard-kpi green">
        <div class="dashboard-kpi-top"><span class="dashboard-kpi-icon">${Icon('file-check')}</span><div class="dashboard-kpi-copy"><strong class="dashboard-kpi-value">${formatDashboardCount(stats.factures_emises)}</strong><span class="dashboard-kpi-label">Factures émises</span></div></div>
        <span class="dashboard-kpi-note">Factures actives, hors devis et annulations</span>
      </article>
      <article class="dashboard-kpi purple">
        <div class="dashboard-kpi-top"><span class="dashboard-kpi-icon">${Icon('users')}</span><div class="dashboard-kpi-copy"><strong class="dashboard-kpi-value">${formatDashboardCount(stats.nouveaux_clients)}</strong><span class="dashboard-kpi-label">Nouveaux clients</span></div></div>
        <span class="dashboard-kpi-note">Ajoutés sur les 30 derniers jours</span>
      </article>
      <article class="dashboard-kpi amber">
        <div class="dashboard-kpi-top"><span class="dashboard-kpi-icon">${Icon('package')}</span><div class="dashboard-kpi-copy"><strong class="dashboard-kpi-value">${amount(stats.valeur_stock)}</strong><span class="dashboard-kpi-label">Valeur du stock</span></div></div>
        <span class="dashboard-kpi-note">Valorisation au coût d’achat</span>
      </article>
    `;
  }

  function renderRecentInvoices(rows) {
    const body = document.getElementById('dernieres-factures-body');
    const statuses = {
      payee: { label: 'Payée', className: 'is-paid' },
      en_attente: { label: 'En attente', className: 'is-pending' },
      en_retard: { label: 'En retard', className: 'is-overdue' },
      annulee: { label: 'Annulée', className: 'is-cancelled' }
    };
    body.innerHTML = rows?.length ? rows.map(invoice => {
      const status = statuses[invoice.statut] || { label: 'Non renseigné', className: 'is-unknown' };
      return '<tr>' +
        '<td data-label="N° facture" class="mono">' + escapeHtml(invoice.numero || '—') + '</td>' +
        '<td data-label="Client">' + escapeHtml(invoice.client_nom || '—') + '</td>' +
        '<td data-label="Émission">' + (invoice.date_emission ? formatDate(invoice.date_emission) : '—') + '</td>' +
        '<td data-label="Statut"><span class="dashboard-invoice-status ' + status.className + '">' + status.label + '</span></td>' +
        '<td data-label="Total TTC" class="mono">' + formatMontant(invoice.total, invoice.devise) + '</td>' +
        '</tr>';
    }).join('') : '<tr><td colspan="5"><div class="dashboard-empty"><i class="ic">' + Icon('file-text') + '</i><br>Aucune facture émise pour l\'instant.</div></td></tr>';
  }

  function renderRecentClients(rows) {
    const target = document.getElementById('derniers-clients');
    target.innerHTML = rows?.length ? rows.map(c => `
      <article class="dashboard-client">
        <div class="avatar">${escapeHtml(initials(c.nom || '?'))}</div>
        <div style="min-width:0;">
          <div class="dashboard-client-name">${escapeHtml(c.nom || 'Client sans nom')}</div>
          <div class="dashboard-client-contact">${escapeHtml(c.telephone || c.email || 'Contact non renseigné')}</div>
        </div>
      </article>`).join('') : '<div class="dashboard-empty">Aucun client enregistré pour l\'instant.</div>';
  }

  async function load() {
    const stats = await Api.get('/dashboard');
    lastDashboardStats = stats;
    renderKpis(stats);
    renderRecentInvoices(stats.dernieres_factures || []);
    renderRecentClients(stats.derniers_clients || []);
    await renderSalesChart(stats);
    await loadChart(periode);
  }

  function dashboardDateParts(date = new Date()) {
    const timeZone = user.fuseau_horaire || 'Africa/Dakar';
    const options = { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' };
    let parts;
    try {
      parts = new Intl.DateTimeFormat('en-CA', options).formatToParts(date);
    } catch {
      parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Africa/Dakar', year: 'numeric', month: '2-digit', day: '2-digit'
      }).formatToParts(date);
    }
    const values = Object.fromEntries(parts.filter(part => part.type !== 'literal').map(part => [part.type, part.value]));
    return { year: Number(values.year), month: Number(values.month), day: Number(values.day) };
  }

  function dashboardMonthRange(period) {
    const monthCount = period === '12m' ? 12 : 6;
    const today = dashboardDateParts();
    const currentMonthIndex = today.year * 12 + today.month - 1;
    const firstMonthIndex = currentMonthIndex - monthCount + 1;
    const firstYear = Math.floor(firstMonthIndex / 12);
    const firstMonth = firstMonthIndex % 12 + 1;
    const pad = value => String(value).padStart(2, '0');
    return {
      from: firstYear + '-' + pad(firstMonth) + '-01',
      to: today.year + '-' + pad(today.month) + '-' + pad(today.day),
      monthCount,
      firstMonthIndex
    };
  }

  function buildDashboardMonthSeries(rows, period) {
    const range = dashboardMonthRange(period);
    const totalsByMonth = new Map((Array.isArray(rows) ? rows : []).map(row => {
      const value = Number(row.total);
      return [String(row.label || ''), Number.isFinite(value) ? value : 0];
    }));
    const labels = [];
    const values = [];
    const labelOptions = period === '12m'
      ? { month: 'short', year: '2-digit', timeZone: 'UTC' }
      : { month: 'short', timeZone: 'UTC' };

    for (let offset = 0; offset < range.monthCount; offset++) {
      const monthIndex = range.firstMonthIndex + offset;
      const year = Math.floor(monthIndex / 12);
      const month = monthIndex % 12;
      const key = year + '-' + String(month + 1).padStart(2, '0');
      const labelDate = new Date(Date.UTC(year, month, 15, 12));
      const rawLabel = new Intl.DateTimeFormat('fr-FR', labelOptions).format(labelDate);
      labels.push(rawLabel.charAt(0).toLocaleUpperCase('fr-FR') + rawLabel.slice(1));
      values.push(totalsByMonth.get(key) ?? 0);
    }

    return { labels, values, monthCount: range.monthCount };
  }

  async function loadChart(period) {
    period = period === '12m' ? '12m' : '6m';
    periode = period;
    const periodSelect = document.getElementById('dashboard-period-select');
    if (periodSelect && periodSelect.value !== period) periodSelect.value = period;

    const range = dashboardMonthRange(period);
    const params = new URLSearchParams({
      group_by: 'month',
      from: range.from,
      to: range.to,
      exclude_cancelled: 'true'
    });
    const { rows } = await Api.get('/rapports/ventes?' + params.toString());
    const series = buildDashboardMonthSeries(rows, period);
    const canvas = document.getElementById('chart-evolution');
    try {
      await window.chartReady;
    } catch (error) {
      const wrap = document.getElementById('chart-wrap');
      if (wrap) wrap.innerHTML = '<div class="dashboard-empty">Le graphique est indisponible sans accès au service de graphiques. Consultez les rapports pour les données.</div>';
      return;
    }

    if (chart) chart.destroy();
    const inkSoft = dashboardThemeColor('--ink-soft', '#655E55');
    const line = dashboardThemeColor('--line', '#E6DED2');
    const surface = dashboardThemeColor('--paper', '#FFFEFC');
    const text = dashboardThemeColor('--ink', '#24211D');
    const accent = dashboardThemeColor('--emerald', '#087A57');
    const ctx = canvas.getContext('2d');
    const gradient = ctx.createLinearGradient(0, 0, 0, 250);
    gradient.addColorStop(0, 'rgba(8,122,87,.18)');
    gradient.addColorStop(1, 'rgba(8,122,87,0)');
    chart = new Chart(canvas, {
      type: 'line',
      data: {
        labels: series.labels,
        datasets: [{
          label: 'Ventes TTC facturées',
          data: series.values,
          borderColor: accent,
          backgroundColor: gradient,
          borderWidth: 3,
          fill: true,
          tension: 0.35,
          pointRadius: series.values.some(value => value !== 0) ? 3 : 0,
          pointHoverRadius: 5,
          pointBackgroundColor: surface,
          pointBorderColor: accent,
          pointBorderWidth: 2
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        transitions: {
          active: { animation: { duration: 0 } },
          resize: { animation: { duration: 0 } },
          show: { animations: { colors: { duration: 0 }, x: { duration: 0 }, y: { duration: 0 } } },
          hide: { animations: { colors: { duration: 0 }, x: { duration: 0 }, y: { duration: 0 } } }
        },
        interaction: { intersect: false, mode: 'index' },
        plugins: {
          legend: { display: false },
          tooltip: { displayColors: false, backgroundColor: surface, titleColor: text, bodyColor: text, borderColor: line, borderWidth: 1, padding: 11 }
        },
        scales: {
          y: { beginAtZero: true, grid: { color: line }, ticks: { color: inkSoft, callback: value => Number(value).toLocaleString('fr-FR') } },
          x: { grid: { display: false }, ticks: { color: inkSoft, maxRotation: 0, autoSkip: true, maxTicksLimit: 7 } }
        }
      }
    });
    canvas.dataset.dashboardPeriod = period;
    canvas.dataset.dashboardMonthCount = String(series.monthCount);
    canvas.setAttribute('aria-label',
      "Ventes TTC facturées sur " + range.monthCount + " mois, hors factures annulées.");
  }

  function formatDashboardCount(value) {
    const count = Number.isFinite(Number(value)) ? Math.max(0, Math.round(Number(value))) : 0;
    if (count < 10000) return count.toLocaleString('fr-FR');
    return new Intl.NumberFormat('fr-FR', {
      notation: 'compact',
      maximumFractionDigits: 1
    }).format(count);
  }

  function formatDashboardCompactAmount(value) {
    const amount = Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;
    return new Intl.NumberFormat('fr-FR', {
      notation: 'compact',
      maximumFractionDigits: 1
    }).format(amount);
  }

  async function renderSalesChart(stats) {
    const amounts = new Map(
      (Array.isArray(stats.repartition_ventes) ? stats.repartition_ventes : [])
        .map(row => [String(row.type_catalogue || ''), Number(row.total_ttc || 0)])
    );
    const chartAmount = type => {
      const value = amounts.get(type);
      return Number.isFinite(value) ? Math.max(0, value) : 0;
    };
    const rows = [
      { label: 'Produits', value: chartAmount('produit'), color: dashboardThemeColor('--emerald', '#087A57') },
      { label: 'Services', value: chartAmount('service'), color: dashboardThemeColor('--navy-800', '#29265E') },
      { label: 'Non classés', value: chartAmount('non_classe'), color: dashboardThemeColor('--ink-soft', '#80796F') }
    ];
    const total = rows.reduce((sum, row) => sum + row.value, 0);
    document.getElementById('sales-total').textContent = formatDashboardCompactAmount(total);
    document.getElementById('sales-legend').innerHTML = rows.map(row =>
      '<div class="dashboard-legend-item">' +
        '<span class="dashboard-legend-dot" style="background:' + row.color + ';"></span>' +
        '<div>' + row.label + '<strong>' + formatMontant(row.value) + '</strong></div>' +
      '</div>'
    ).join('');
    const canvas = document.getElementById('chart-repartition');
    try {
      await window.chartReady;
    } catch (error) {
      const graphic = canvas.closest('.dashboard-donut-graphic');
      if (graphic) graphic.innerHTML = '<div class="dashboard-empty">Le graphique est indisponible sans accès au service de graphiques.</div>';
      return;
    }
    if (salesChart) salesChart.destroy();
    salesChart = new Chart(canvas, {
      type: 'doughnut',
      data: {
        labels: rows.map(row => row.label),
        datasets: [{
          data: total ? rows.map(row => row.value) : [1],
          backgroundColor: total ? rows.map(row => row.color) : [dashboardThemeColor('--line', '#E6DED2')],
          borderWidth: 0,
          hoverOffset: 4
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: true,
        cutout: '69%',
        animation: false,
        transitions: { active: { animation: { duration: 0 } }, resize: { animation: { duration: 0 } } },
        plugins: {
          legend: { display: false },
          tooltip: {
            enabled: total > 0,
            backgroundColor: dashboardThemeColor('--paper', '#FFFEFC'),
            titleColor: dashboardThemeColor('--ink', '#24211D'),
            bodyColor: dashboardThemeColor('--ink', '#24211D'),
            borderColor: dashboardThemeColor('--line', '#E6DED2'),
            borderWidth: 1,
            callbacks: {
              label: context => context.label + ': ' + formatMontant(context.parsed)
            }
          }
        }
      }
    });
    canvas.setAttribute('aria-label',
      'Répartition des ventes : montants TTC facturés par type de catalogue, hors factures annulées. Montant total TTC : ' +
      formatMontant(total) + '. ' +
      rows.map(row => row.label + ' : ' + formatMontant(row.value)).join('; ') + '.');
  }

  function setPeriode(period) {
    loadChart(period).catch(error => showFatalError(error.message));
  }

  document.addEventListener('sf:theme-change', () => {
    loadChart(periode).catch(error => showFatalError(error.message));
    if (lastDashboardStats) {
      renderSalesChart(lastDashboardStats).catch(error => showFatalError(error.message));
    }
  });

  load().catch(error => showFatalError(error.message));
