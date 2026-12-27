  requireAuthPage();
  renderSidebar('rapports');

  let chart;
  let currentRows = [];
  let currentGroupBy = 'month';

  function appliquerRapport() {
    return loadVentes().catch(err => alert(err.message));
  }

  function reportsThemeColor(token, fallback) {
    return getComputedStyle(document.documentElement).getPropertyValue(token).trim() || fallback;
  }

  async function renderSalesChart(rows) {
    await window.chartReady;
    if (chart) chart.destroy();
    const inkSoft = reportsThemeColor('--ink-soft', '#655E55');
    const line = reportsThemeColor('--line', '#E6DED2');
    const surface = reportsThemeColor('--paper', '#FFFEFC');
    const text = reportsThemeColor('--ink', '#24211D');
    const salesColor = reportsThemeColor('--workspace-blue', reportsThemeColor('--emerald', '#087A57'));
    chart = new Chart(document.getElementById('chart-ventes'), {
      type: 'bar',
      data: {
        labels: rows.length ? rows.map(r => r.label) : ['—'],
        datasets: [{ label: 'Total', data: rows.length ? rows.map(r => r.total) : [0], backgroundColor: salesColor, borderRadius: 6, maxBarThickness: 44 }]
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
    renderSalesChart(currentRows).catch(error => showFatalError(error.message));
  });

  async function loadComptabilite() {
    const from = document.getElementById('from').value;
    const to = document.getElementById('to').value;
    const qs = new URLSearchParams();
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);
    const stats = await Api.get('/rapports/comptabilite?' + qs.toString());
    document.getElementById('rec-recettes').textContent = formatMontant(stats.recettes);
    document.getElementById('rec-depenses').textContent = formatMontant(stats.depenses);
    document.getElementById('rec-benefice').textContent = formatMontant(stats.benefice);
    document.getElementById('rec-tva').textContent = formatMontant(stats.tva_collectee);
    const netSales = document.getElementById('rec-sales-net-summary');
    if (netSales) {
      netSales.textContent = 'TTC facturé : ' + formatMontant(stats.factures_ttc_hors_annulees) +
        ' · Avoirs validés TTC : ' + formatMontant(stats.avoirs_valides_ttc) +
        ' · Ventes nettes TTC après avoirs : ' + formatMontant(stats.ventes_nettes_ttc_apres_avoirs);
    }
  }

  async function loadVentes() {
    const from = document.getElementById('from').value;
    const to = document.getElementById('to').value;
    const group_by = document.getElementById('group_by').value;
    currentGroupBy = group_by;
    const qs = new URLSearchParams({ group_by });
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);

    const { rows } = await Api.get('/rapports/ventes?' + qs.toString());
    currentRows = rows;

    const labels = { day: 'jour', week: 'semaine', month: 'mois', year: 'année', client: 'client', produit: 'produit' };
    document.getElementById('chart-title').textContent = `Ventes par ${labels[group_by]}`;

    renderSalesChart(rows).catch(error => showFatalError(error.message));

    const isProduit = group_by === 'produit';
    const firstColumnLabel = isProduit
      ? 'Produit'
      : labels[group_by].charAt(0).toUpperCase() + labels[group_by].slice(1);
    const secondColumnLabel = isProduit ? 'Quantité vendue' : 'Factures';
    document.getElementById('table-head').innerHTML =
      `<tr><th>${firstColumnLabel}</th><th>${secondColumnLabel}</th><th>Total</th></tr>`;

    document.getElementById('table-body').innerHTML = rows.length ? rows.map(r => isProduit
      ? `<tr><td data-label="${firstColumnLabel}">${escapeHtml(r.label)}</td><td data-label="${secondColumnLabel}" class="mono">${r.quantite}</td><td data-label="Total" class="mono">${formatMontant(r.total)}</td></tr>`
      : `<tr><td data-label="${firstColumnLabel}">${escapeHtml(r.label)}</td><td data-label="${secondColumnLabel}" class="mono">${r.nb_factures}</td><td data-label="Total" class="mono">${formatMontant(r.total)}</td></tr>`
    ).join('') : `<tr><td colspan="3"><div class="empty-state"><div class="ic">${Icon('bar-chart')}</div>Aucune donnée pour cette période</div></td></tr>`;

    loadComptabilite().catch(err => alert(err.message));
  }

  function csvCell(value, numeric = false) {
    let text = String(value ?? '');
    // MySQL renvoie parfois les DECIMAL sous forme de chaînes : seules les colonnes
    // numériques explicitement déclarées acceptent cette représentation sans préfixe.
    const validNumber = numeric && /^-?\d+(?:\.\d+)?$/.test(text);
    // Les libellés viennent de données utilisateur : neutraliser les formules après
    // tout préfixe de contrôle/espace sans altérer les valeurs numériques validées.
    if (!validNumber && typeof value === 'string' && /^[\u0000-\u0020]*[=+\-@]/.test(text)) {
      text = "'" + text;
    }
    // Toujours citer les cellules : protège les séparateurs, guillemets et retours à la ligne.
    return '"' + text.replace(/"/g, '""') + '"';
  }
  function exportCsv() {
    if (!currentRows.length) { alert('Aucune donnée à exporter.'); return; }
    const isProduit = currentGroupBy === 'produit';
    const header = isProduit ? ['Produit', 'Quantite', 'Total'] : ['Periode', 'Factures', 'Total'];
    const lines = [header.map(value => csvCell(value)).join(';')];
    currentRows.forEach(r => {
      const values = isProduit ? [r.label, r.quantite, r.total] : [r.label, r.nb_factures, r.total];
      lines.push(values.map((value, index) => csvCell(value, index > 0)).join(';'));
    });
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    Api.saveBlob(blob, `rapport-ventes-${currentGroupBy}.csv`);
  }

  async function exportExcel() {
    const from = document.getElementById('from').value;
    const to = document.getElementById('to').value;
    const qs = new URLSearchParams({ group_by: currentGroupBy });
    if (from) qs.set('from', from);
    if (to) qs.set('to', to);

    try {
      await Api.download('/rapports/export-excel?' + qs.toString(), {
        filename: 'rapport-sunupilot.xlsx',
        errorMessage: "Impossible de générer le fichier Excel."
      });
    } catch (err) {
      alert(err.message);
    }
  }

  loadVentes().catch(err => showFatalError(err.message));
