const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { localDateString } = require('../utils/local-date');
const { resolveTenant, requirePermission } = require('../middleware/tenant');

const router = express.Router();
router.use(requireAuth, resolveTenant, requirePermission);

// Dashboard is read-heavy. Keep a very short per-user cache and, more importantly,
// deduplicate concurrent requests for the same user. This prevents opening several
// identical MySQL queries when a page/SPA retries or when multiple dashboard widgets
// request the same data at once. The cache is intentionally short so business data
// remains fresh and is bounded to avoid unbounded memory growth.
const DASHBOARD_CACHE_TTL_MS = Math.max(250, Number(process.env.DASHBOARD_CACHE_TTL_MS) || 1000);
const DASHBOARD_CACHE_MAX = 2000;
const dashboardCache = new Map();
const dashboardInFlight = new Map();

function pruneDashboardCache(now = Date.now()) {
  for (const [key, entry] of dashboardCache) {
    if (entry.expiresAt <= now) dashboardCache.delete(key);
  }
  while (dashboardCache.size > DASHBOARD_CACHE_MAX) {
    dashboardCache.delete(dashboardCache.keys().next().value);
  }
}

function emptyDashboard() {
  return {
    chiffre_affaires: 0,
    factures_emises: 0,
    nouveaux_clients: 0,
    valeur_stock: 0,
    factures_payees: { n: 0, total: 0 },
    factures_en_attente: { n: 0, total: 0 },
    factures_en_retard: { n: 0, total: 0 },
    derniers_paiements: [],
    dernieres_factures: [],
    derniers_clients: [],
    evolution_mensuelle: [],
    top_clients: [],
    top_produits: [],
    repartition_ventes: [],
    tresorerie: 0
  };
}

async function buildDashboard(userId) {
  // The civil date used for due/overdue status belongs to the company, not the DB host.
  // This is a lightweight indexed lookup; invoice/expense aggregation remains a single summary query.
  const [accountRows] = await pool.query(
    'SELECT fuseau_horaire FROM users WHERE id = ? LIMIT 1',
    [userId]
  );
  const localToday = localDateString(accountRows?.[0]?.fuseau_horaire || 'Africa/Dakar');

  // One summary query replaces the old factures + depenses queries. It also gives us
  // invoice_count so a brand-new account does not needlessly execute four more joins.
  // Le champ historique chiffre_affaires reste exposé pour compatibilité API : il mesure
  // les paiements enregistrés (y compris ceux d'une facture annulée ensuite), pas les ventes facturées.
  // Aucun flux de remboursement n'est modélisé ici ; ne pas présenter cette somme comme un solde bancaire.
  const [summaryRows] = await pool.query(
    `SELECT
       COUNT(*) AS invoice_count,
       COALESCE(SUM(f.montant_paye),0) AS chiffre_affaires,
       COALESCE(SUM(CASE WHEN f.statut = 'payee' THEN 1 ELSE 0 END),0) AS payees_n,
       COALESCE(SUM(CASE WHEN f.statut = 'payee' THEN f.montant_paye ELSE 0 END),0) AS payees_total,
       COALESCE(SUM(CASE WHEN f.statut = 'en_attente' AND (f.date_echeance IS NULL OR f.date_echeance >= ?)
                         AND GREATEST(f.total - f.montant_paye - COALESCE(a.total,0),0) > 0.01 THEN 1 ELSE 0 END),0) AS attente_n,
       COALESCE(SUM(CASE WHEN f.statut = 'en_attente' AND (f.date_echeance IS NULL OR f.date_echeance >= ?)
                         THEN GREATEST(f.total - f.montant_paye - COALESCE(a.total,0),0) ELSE 0 END),0) AS attente_total,
       COALESCE(SUM(CASE WHEN (f.statut = 'en_retard' OR (f.statut = 'en_attente' AND f.date_echeance IS NOT NULL AND f.date_echeance < ?))
                         AND GREATEST(f.total - f.montant_paye - COALESCE(a.total,0),0) > 0.01 THEN 1 ELSE 0 END),0) AS retard_n,
       COALESCE(SUM(CASE WHEN (f.statut = 'en_retard' OR (f.statut = 'en_attente' AND f.date_echeance IS NOT NULL AND f.date_echeance < ?))
                         THEN GREATEST(f.total - f.montant_paye - COALESCE(a.total,0),0) ELSE 0 END),0) AS retard_total,
       SUM(CASE WHEN f.statut <> 'annulee' THEN 1 ELSE 0 END) AS factures_emises,
       (SELECT COUNT(*) FROM clients c WHERE c.user_id = ? AND c.created_at >= DATE_SUB(?, INTERVAL 30 DAY)) AS nouveaux_clients,
       (SELECT COALESCE(SUM(GREATEST(0, COALESCE(stocks.quantite, p.stock)) * p.prix_achat),0)
          FROM produits p
          LEFT JOIN (
            SELECT produit_id, SUM(quantite) AS quantite
              FROM pro_stocks_entrepots
             WHERE user_id = ?
             GROUP BY produit_id
          ) stocks ON stocks.produit_id = p.id
         WHERE p.user_id = ?) AS valeur_stock,
       (SELECT COALESCE(SUM(d.montant),0) FROM depenses d WHERE d.user_id = ?) AS total_depenses
     FROM factures f
     LEFT JOIN (
       SELECT user_id, facture_id, SUM(montant) AS total
         FROM pro_avoirs WHERE statut = 'valide'
        GROUP BY user_id, facture_id
     ) a ON a.user_id = f.user_id AND a.facture_id = f.id
     WHERE f.user_id = ? AND f.type = 'facture'`,
    [localToday, localToday, localToday, localToday, userId, localToday, userId, userId, userId, userId]
  );
  const summary = summaryRows?.[0] || {};

  const base = {
    chiffre_affaires: Number(summary?.chiffre_affaires || 0),
    factures_emises: Number(summary?.factures_emises || 0),
    nouveaux_clients: Number(summary?.nouveaux_clients || 0),
    valeur_stock: Number(summary?.valeur_stock || 0),
    factures_payees: { n: Number(summary?.payees_n || 0), total: Number(summary?.payees_total || 0) },
    factures_en_attente: { n: Number(summary?.attente_n || 0), total: Number(summary?.attente_total || 0) },
    factures_en_retard: { n: Number(summary?.retard_n || 0), total: Number(summary?.retard_total || 0) },
    // Champ historique conservé pour compatibilité : écart cumulé paiements enregistrés - dépenses,
    // pas un solde bancaire (les remboursements et autres mouvements ne sont pas modélisés).
    tresorerie: Number(summary?.chiffre_affaires || 0) - Number(summary?.total_depenses || 0)
  };

  // Always keep the latest clients available. Invoice-related widgets can safely be
  // returned empty when the account has no invoices, avoiding unnecessary DB work for
  // the thousands of newly-created accounts used by load tests.
  if (Number(summary?.invoice_count || 0) === 0) {
    // Compte neuf / sans facture : conserver la liste des derniers clients tout en
    // évitant les quatre lectures métier supplémentaires. Le fuseau et l'agrégat résumé
    // sont deux lectures légères, puis une seule lecture récupère les derniers clients.
        const [rows] = await pool.query(
      `SELECT 'client' AS row_type, c.id, c.user_id, c.nom, c.email, c.telephone, c.adresse, c.created_at
         FROM clients c
        WHERE c.user_id = ?
        ORDER BY c.created_at DESC
        LIMIT 5`,
      [userId]
    );
    const derniersClients = (rows || []).map(({ row_type, ...client }) => client);
    return { ...base, derniers_paiements: [], dernieres_factures: [], derniers_clients: derniersClients, evolution_mensuelle: [], top_clients: [], top_produits: [], repartition_ventes: [] };
  }

  // These independent reads are deliberately kept as separate result sets:
  // this preserves compatibility with existing MySQL/WAMP installations without enabling
  // multipleStatements globally. They execute concurrently, but only after the inexpensive
  // summary has established that the user actually has invoice data.
  const [
    [derniersPaiements],
    [derniersClients],
    [evolutionMensuelle],
    [topClients],
    [topProduits],
    [dernieresFactures],
    [repartitionVentes]
  ] = await Promise.all([
    pool.query(
      `SELECT p.*, f.numero, c.nom as client_nom FROM paiements p
       JOIN factures f ON f.id = p.facture_id AND f.user_id = p.user_id JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id
       WHERE p.user_id = ? ORDER BY p.date_paiement DESC LIMIT 5`,
      [userId]
    ),
    pool.query(`SELECT * FROM clients WHERE user_id = ? ORDER BY created_at DESC LIMIT 5`, [userId]),
    pool.query(
      `SELECT DATE_FORMAT(date_emission, '%Y-%m') as mois, COALESCE(SUM(total),0) as total
       FROM factures
       WHERE user_id = ? AND type = 'facture' AND statut <> 'annulee'
         AND date_emission >= DATE_SUB(DATE_FORMAT(?, '%Y-%m-01'), INTERVAL 5 MONTH) AND date_emission <= ?
       GROUP BY mois ORDER BY mois`,
      [userId, localToday, localToday]
    ),
    pool.query(
      `SELECT c.id, c.nom, COUNT(f.id) as nb_factures, COALESCE(SUM(f.total),0) as total
       FROM clients c JOIN factures f ON f.client_id = c.id AND f.user_id = c.user_id
       WHERE c.user_id = ? AND f.type = 'facture'
       GROUP BY c.id, c.nom ORDER BY total DESC LIMIT 5`,
      [userId]
    ),
    pool.query(
      `SELECT fl.designation, SUM(fl.quantite) as quantite_totale, COALESCE(SUM(fl.total_ligne),0) as total
       FROM facture_lignes fl JOIN factures f ON f.id = fl.facture_id
       WHERE f.user_id = ? AND f.type = 'facture'
       GROUP BY fl.designation ORDER BY total DESC LIMIT 5`,
      [userId]
    ),
    pool.query(
      `SELECT f.id, f.numero, f.date_emission, f.statut, f.total, f.devise, c.nom AS client_nom
       FROM factures f
       LEFT JOIN clients c ON c.id = f.client_id AND c.user_id = f.user_id
       WHERE f.user_id = ? AND f.type = 'facture'
       ORDER BY f.date_emission DESC, f.id DESC
       LIMIT 5`,
      [userId]
    ),
    pool.query(
      `SELECT
         CASE
           WHEN p.id IS NULL THEN 'non_classe'
           WHEN p.type_catalogue = 'service' THEN 'service'
           WHEN p.type_catalogue = 'produit' THEN 'produit'
           ELSE 'non_classe'
         END AS type_catalogue,
         COALESCE(SUM(fl.total_ligne), 0) AS total_ttc,
         COUNT(*) AS nombre_lignes
       FROM facture_lignes fl
       JOIN factures f ON f.id = fl.facture_id
       LEFT JOIN produits p ON p.id = fl.produit_id AND p.user_id = f.user_id
       WHERE f.user_id = ? AND f.type = 'facture' AND f.statut <> 'annulee'
       GROUP BY CASE
         WHEN p.id IS NULL THEN 'non_classe'
         WHEN p.type_catalogue = 'service' THEN 'service'
         WHEN p.type_catalogue = 'produit' THEN 'produit'
         ELSE 'non_classe'
       END`,
      [userId]
    )
  ]);

  return {
    ...base,
    derniers_paiements: derniersPaiements || [],
    dernieres_factures: dernieresFactures || [],
    derniers_clients: derniersClients || [],
    evolution_mensuelle: evolutionMensuelle || [],
    top_clients: topClients || [],
    top_produits: topProduits || [],
    repartition_ventes: repartitionVentes || []
  };
}

/**
 * @openapi
 * /dashboard:
 *   get:
 *     summary: Indicateurs de paiements enregistrés, factures, ventes facturées et stock
 *     tags: [Tableau de bord]
 *     responses:
 *       200:
 *         description: Statistiques calculées pour l'utilisateur connecté.
 */
router.get('/', async (req, res, next) => {
  const userId = req.tenantId;
  const key = String(userId);
  const now = Date.now();

  try {
    pruneDashboardCache(now);
    const cached = dashboardCache.get(key);
    if (cached && cached.expiresAt > now) {
      // Refresh recency without changing the short TTL policy.
      dashboardCache.delete(key);
      dashboardCache.set(key, cached);
      return res.json(cached.value);
    }

    // Only one build per user at a time. Other concurrent requests await the same promise
    // instead of multiplying the six DB queries by the number of open tabs/connections.
    let pending = dashboardInFlight.get(key);
    if (!pending) {
      pending = buildDashboard(userId)
        .then(value => {
          dashboardCache.delete(key);
          dashboardCache.set(key, { value, expiresAt: Date.now() + DASHBOARD_CACHE_TTL_MS });
          return value;
        })
        .finally(() => dashboardInFlight.delete(key));
      dashboardInFlight.set(key, pending);
    }

    return res.json(await pending);
  } catch (err) {
    next(err);
  }
});

module.exports = router;
