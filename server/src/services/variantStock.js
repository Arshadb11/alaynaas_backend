/**
 * Per-size stock for the optional 10ml variant.
 *
 * product_country_pricing.stock_10ml:
 *   NULL  -> the 10ml size shares the main stock (stock_quantity), as before.
 *   0..n  -> the 10ml size has its own stock, and stock_quantity counts only the main size (e.g. 100ml).
 *
 * Order lines record the size in order_items.size_name ('10ml' for the small size), so every deduct
 * and restock goes through stockColumn() to touch the right counter.
 * The column is added on first use, so no manual migration is needed.
 */
const db = require('../config/db');
const { ATELIER_SAMPLE_KINDS } = require('../../../shared/atelier-constants.cjs');

// Free Atelier samples (2ml vials, bakhoor and ma'attar pieces) come from the sample stock, never the shop's
const SAMPLE_SIZES = new Set(Object.values(ATELIER_SAMPLE_KINDS).map((k) => k.size));
const isSampleLine = (sizeName) => SAMPLE_SIZES.has(String(sizeName || '').trim());

let ready = null;
function ensureVariantStockSchema() {
  if (!ready) {
    ready = (async () => {
      const cols = await db.query("SHOW COLUMNS FROM product_country_pricing LIKE 'stock_10ml'");
      if (!cols.length) {
        await db.query('ALTER TABLE product_country_pricing ADD COLUMN stock_10ml INT NULL DEFAULT NULL AFTER stock_quantity');
      }
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

const is10ml = (sizeName) => String(sizeName || '').trim().toLowerCase() === '10ml';

/** Has its own 10ml counter (a number, not NULL). */
const hasOwn10mlStock = (row) => row && row.stock_10ml !== null && row.stock_10ml !== undefined;

/** Units available for a size, from a pricing row carrying stock_quantity and stock_10ml. */
function availableFor(row, sizeName) {
  if (!row) return 0;
  if (is10ml(sizeName) && hasOwn10mlStock(row)) return parseInt(row.stock_10ml, 10) || 0;
  return parseInt(row.stock_quantity, 10) || 0;
}

/** Which column a line of this size draws from. */
function stockColumn(row, sizeName) {
  return is10ml(sizeName) && hasOwn10mlStock(row) ? 'stock_10ml' : 'stock_quantity';
}

/**
 * Add (delta > 0) or remove (delta < 0) units for one order line, inside a transaction connection.
 * With check = true a removal fails when there is not enough stock (message built by onShort).
 */
async function adjustLine(conn, { productId, countryId, sizeName, delta, check = false, onShort }) {
  if (isSampleLine(sizeName)) return;
  const [rows] = await conn.execute(
    `SELECT stock_quantity, stock_10ml FROM product_country_pricing WHERE product_id = ? AND country_id = ? FOR UPDATE`,
    [productId, countryId]
  );
  const row = rows[0];
  if (check && delta < 0 && (!row || availableFor(row, sizeName) < -delta)) {
    throw Object.assign(new Error(onShort ? onShort(availableFor(row, sizeName)) : `Insufficient stock for product ID #${productId}`), { statusCode: 400 });
  }
  if (!row) return;
  const col = stockColumn(row, sizeName);
  await conn.execute(
    `UPDATE product_country_pricing SET ${col} = ${col} + ? WHERE product_id = ? AND country_id = ?`,
    [delta, productId, countryId]
  );
}

/** Storefront variant list with per-size availability. [] unless a 10ml price is set. */
function buildVariants(sizeLabel, price, price10ml, row = null) {
  const p10 = parseFloat(price10ml);
  if (!(p10 > 0)) return [];
  const mainLabel = sizeLabel && sizeLabel.toLowerCase() !== '10ml' ? sizeLabel : '100ml';
  const open = !row || row.is_available === undefined || Boolean(row.is_available);
  const inStock = (size) => (row ? open && availableFor(row, size) > 0 : true);
  return [
    { key: mainLabel, label: mainLabel, price: parseFloat(price) || 0, in_stock: inStock(mainLabel) },
    { key: '10ml', label: '10ml', price: p10, in_stock: inStock('10ml') },
  ];
}

/** Any size of the product can be bought (used for the product-level in_stock flag). */
function anyInStock(row) {
  if (!row || !Boolean(row.is_available)) return false;
  if ((parseInt(row.stock_quantity, 10) || 0) > 0) return true;
  return parseFloat(row.price_10ml) > 0 && hasOwn10mlStock(row) && (parseInt(row.stock_10ml, 10) || 0) > 0;
}

/**
 * Order rows for stock moves, plus one row per perfume chosen inside a build-your-own set
 * (stored in bundle_items_snapshot with pick: true), so cancelling, returning or restoring an order
 * moves the 10ml bottles too. Rows must include bundle_items_snapshot.
 */
function withSetPicks(rows) {
  const out = [];
  for (const r of rows || []) {
    out.push(r);
    let snap = r.bundle_items_snapshot;
    if (typeof snap === 'string') { try { snap = JSON.parse(snap); } catch { snap = null; } }
    if (!Array.isArray(snap)) continue;
    for (const s of snap) {
      if (s && s.pick && s.product_id) out.push({ product_id: s.product_id, quantity: (Number(s.quantity) || 1) * r.quantity, size_name: s.size || '10ml' });
    }
  }
  return out;
}

module.exports = { ensureVariantStockSchema, is10ml, isSampleLine, availableFor, stockColumn, adjustLine, buildVariants, anyInStock, withSetPicks };
