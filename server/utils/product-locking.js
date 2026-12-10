'use strict';

 /**
  * Verrouille les produits d'un document pour sérialiser l'écriture de ses lignes
  * avec DELETE /produits. Les identifiants sont dédupliqués et verrouillés par ordre
  * croissant pour éviter les cycles entre plusieurs documents concurrents.
  */
async function lockTenantProductIds(conn, tenantId, productIds) {
  const ids = [...new Set((Array.isArray(productIds) ? productIds : [])
    .map(value => Number(value))
    .filter(id => Number.isSafeInteger(id) && id > 0)
  )].sort((a, b) => a - b);

  if (!ids.length) return new Set();

  const placeholders = ids.map(() => '?').join(',');
  const [rows] = await conn.query(
    `SELECT id FROM produits
      WHERE user_id = ? AND id IN (${placeholders})
      ORDER BY id FOR UPDATE`,
    [tenantId, ...ids]
  );
  return new Set(rows.map(row => Number(row.id)));
}

/**
 * Détache proprement les produits qui n'existent plus ou n'appartiennent plus
 * au tenant verrouillé : la désignation et les montants de la ligne sont conservés.
 */
function detachMissingProductIds(lines, lockedProductIds) {
  if (!Array.isArray(lines)) return lines;

  for (const line of lines) {
    if (!line || typeof line !== 'object' ||
        line.produit_id === null || line.produit_id === undefined || line.produit_id === '') {
      continue;
    }
    const id = Number(line.produit_id);
    if (!Number.isSafeInteger(id) || id <= 0 || !lockedProductIds.has(id)) {
      line.produit_id = null;
    }
  }
  return lines;
}

module.exports = { lockTenantProductIds, detachMissingProductIds };
