/**
 * CouponService: discount codes customers type at checkout (Admin > Storefront > Coupons).
 *
 * A coupon takes `percent_off` off the eligible lines: every line, or only one product (`product_id`),
 * optionally capped to `max_units` units (the most expensive units are discounted first).
 * It can also make delivery free. Limits: `max_uses` in total and `per_phone` per customer phone number,
 * counted from orders that were not cancelled, between `starts_at` and `ends_at`.
 *
 * The checkout re-checks the code inside the order transaction (coupon row locked), so a code can
 * never be used more times than allowed. Tables are created on first use: no manual migration.
 */
const db = require('../config/db');
const loggerService = require('./logger.service');

const err = (message, statusCode = 400) => Object.assign(new Error(message), { statusCode });
const normalize = (code) => String(code || '').trim().toUpperCase().replace(/[\s_.]+/g, '-').replace(/-{2,}/g, '-').replace(/^-|-$/g, '');
const phoneKey = (phone) => String(phone || '').replace(/\D/g, '').slice(-9);
const money = (n) => parseFloat((Number(n) || 0).toFixed(3));

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS coupons (
          id INT AUTO_INCREMENT PRIMARY KEY,
          code VARCHAR(40) NOT NULL UNIQUE,
          description VARCHAR(255) NULL,
          percent_off DECIMAL(5,2) NOT NULL DEFAULT 0,
          product_id INT NULL,
          max_units INT NULL,
          free_shipping TINYINT(1) NOT NULL DEFAULT 0,
          max_uses INT NULL,
          per_phone INT NULL DEFAULT 1,
          starts_at DATETIME NULL,
          ends_at DATETIME NULL,
          is_active TINYINT(1) NOT NULL DEFAULT 1,
          created_by INT NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
      await db.query(`
        CREATE TABLE IF NOT EXISTS coupon_redemptions (
          id INT AUTO_INCREMENT PRIMARY KEY,
          coupon_id INT NOT NULL,
          order_id INT NOT NULL,
          phone_key VARCHAR(20) NULL,
          discount DECIMAL(12,3) NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_coupon_red (coupon_id),
          INDEX idx_coupon_phone (coupon_id, phone_key)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

/** Run a query on the transaction connection when given, else on the pool. */
const run = async (conn, sql, params = []) => (conn ? (await conn.execute(sql, params))[0] : db.query(sql, params));

/** Redemptions that still count (their order was not cancelled). */
async function usesOf(conn, couponId, phone) {
  const params = [couponId];
  let extra = '';
  if (phone !== undefined) { extra = ' AND r.phone_key = ?'; params.push(phoneKey(phone)); }
  const rows = await run(conn,
    `SELECT COUNT(*) AS n FROM coupon_redemptions r JOIN orders o ON o.id = r.order_id
     WHERE r.coupon_id = ? AND o.status <> 'cancelled'${extra}`, params);
  return Number(rows[0]?.n || 0);
}

class CouponService {
  /**
   * Check a code against the bag and return what it gives.
   * @param lines [{ product_id, unit_price, quantity }] priced server-side
   * @param opts  { phone, conn, lock } lock = take a row lock (inside the order transaction)
   * @returns {{ coupon, discount, free_shipping, label }}
   */
  async evaluate(code, lines, { phone, conn, lock = false } = {}) {
    await ensureSchema();
    const c = normalize(code);
    if (!c) throw err('Please enter a coupon code');
    // Exact code first; else ignore dashes/underscores/spaces, so DUBAI_TRAILS or "dubai trails" finds DUBAI-TRAILS.
    const loose = c.replace(/[^A-Z0-9]/g, '');
    const [coupon] = await run(conn,
      `SELECT * FROM coupons WHERE code = ? OR REPLACE(code, '-', '') = ? ORDER BY (code = ?) DESC, id LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
      [c, loose, c]);
    if (!coupon || !coupon.is_active) throw err('This coupon code is not valid');
    const now = Date.now();
    if (coupon.starts_at && new Date(coupon.starts_at).getTime() > now) throw err('This coupon is not active yet');
    if (coupon.ends_at && new Date(coupon.ends_at).getTime() < now) throw err('This coupon has expired');
    if (coupon.max_uses != null && await usesOf(conn, coupon.id) >= coupon.max_uses) throw err('This coupon has already been used');
    if (coupon.per_phone != null && phoneKey(phone) && await usesOf(conn, coupon.id, phone) >= coupon.per_phone) {
      throw err('This coupon was already used with this phone number');
    }

    const eligible = lines.filter((l) => !coupon.product_id || Number(l.product_id) === Number(coupon.product_id));
    if (!eligible.length) {
      let name = 'a specific product';
      if (coupon.product_id) {
        const [p] = await run(conn, 'SELECT name FROM products WHERE id = ?', [coupon.product_id]);
        if (p) name = p.name;
      }
      throw err(`This coupon is for ${name}. Add it to your bag to use the code.`);
    }
    // Unit by unit, most expensive first, up to max_units
    const units = eligible.flatMap((l) => Array.from({ length: Math.max(0, parseInt(l.quantity, 10) || 0) }, () => ({ line: lines.indexOf(l), price: Number(l.unit_price) || 0 })))
      .sort((a, b) => b.price - a.price)
      .slice(0, coupon.max_units != null ? coupon.max_units : undefined);
    const pct = Number(coupon.percent_off) || 0;
    const discount = money(units.reduce((s, u) => s + u.price, 0) * pct / 100);
    // Discount per bag line (same order as `lines`), so the checkout can show the reduced line price
    const perLine = lines.map(() => 0);
    units.forEach((u) => { perLine[u.line] += u.price * pct / 100; });
    const line_discounts = perLine.map(money);
    const label = [pct ? `${pct % 1 ? pct : Math.round(pct)}% off` : '', coupon.free_shipping ? 'free delivery' : ''].filter(Boolean).join(' + ');
    return { coupon, discount, line_discounts, free_shipping: Boolean(coupon.free_shipping), label };
  }

  /** Inside the order transaction, after the order row exists. */
  async redeem(conn, { couponId, orderId, phone, discount }) {
    await run(conn, 'INSERT INTO coupon_redemptions (coupon_id, order_id, phone_key, discount) VALUES (?, ?, ?, ?)',
      [couponId, orderId, phoneKey(phone) || null, money(discount)]);
  }

  /**
   * Storefront preview: price the bag from the database (AE) and evaluate the code.
   * @param items [{ id, qty, variant }]
   */
  async preview(code, items, phone) {
    const lines = [];
    for (const it of items || []) {
      const productId = parseInt(it.id || it.product_id, 10);
      if (!productId) continue;
      const [row] = await db.query(
        `SELECT pcp.price, pcp.price_10ml FROM product_country_pricing pcp
         JOIN countries c ON c.id = pcp.country_id AND c.code = 'AE'
         JOIN products p ON p.id = pcp.product_id AND p.status = 'active' AND p.deleted_at IS NULL
         WHERE pcp.product_id = ?`, [productId]);
      if (!row) continue;
      const ten = String(it.variant || '').toLowerCase() === '10ml' && parseFloat(row.price_10ml) > 0;
      lines.push({ product_id: productId, variant: it.variant || null, unit_price: parseFloat(ten ? row.price_10ml : row.price) || 0, quantity: Math.max(1, parseInt(it.qty, 10) || 1) });
    }
    const r = await this.evaluate(code, lines, { phone });
    const lineOff = lines
      .map((l, i) => ({ id: l.product_id, variant: l.variant, discount: r.line_discounts[i] }))
      .filter((l) => l.discount > 0);
    return { code: r.coupon.code, discount: r.discount, free_shipping: r.free_shipping, label: r.label, lines: lineOff };
  }

  /* ── Admin ── */
  async list() {
    await ensureSchema();
    const rows = await db.query(
      `SELECT c.*, p.name AS product_name,
         (SELECT COUNT(*) FROM coupon_redemptions r JOIN orders o ON o.id = r.order_id WHERE r.coupon_id = c.id AND o.status <> 'cancelled') AS uses,
         (SELECT GROUP_CONCAT(o.order_number ORDER BY r.id SEPARATOR ', ') FROM coupon_redemptions r JOIN orders o ON o.id = r.order_id WHERE r.coupon_id = c.id) AS orders
       FROM coupons c LEFT JOIN products p ON p.id = c.product_id
       ORDER BY c.created_at DESC, c.id DESC`
    );
    return rows.map((r) => ({ ...r, uses: Number(r.uses), is_active: Boolean(r.is_active), free_shipping: Boolean(r.free_shipping) }));
  }

  async create(data, user, req) {
    await ensureSchema();
    const code = normalize(data.code);
    if (!/^[A-Z0-9-]{3,40}$/.test(code)) throw err('Codes use 3 to 40 letters, numbers or dashes');
    const [dup] = await db.query('SELECT id FROM coupons WHERE code = ?', [code]);
    if (dup) throw err(`The code ${code} already exists`, 409);
    if (data.product_id) {
      const [p] = await db.query('SELECT id FROM products WHERE id = ? AND deleted_at IS NULL', [data.product_id]);
      if (!p) throw err('That product does not exist');
    }
    const id = await db.insert('coupons', {
      code,
      description: data.description || null,
      percent_off: Math.min(100, Math.max(0, Number(data.percent_off) || 0)),
      product_id: data.product_id || null,
      max_units: data.max_units || null,
      free_shipping: data.free_shipping ? 1 : 0,
      max_uses: data.max_uses || null,
      per_phone: data.per_phone === null ? null : (data.per_phone || 1),
      starts_at: data.starts_at || null,
      ends_at: data.ends_at || null,
      is_active: data.is_active === false ? 0 : 1,
      created_by: user?.id || null,
    });
    await loggerService.logAction({
      userId: user?.id, userEmail: user?.email, action: 'CREATE_COUPON', category: 'settings',
      targetType: 'coupon', targetId: id, targetLabel: code, req,
    });
    return { id, code };
  }

  async update(id, data, user, req) {
    await ensureSchema();
    const [row] = await db.query('SELECT id, code FROM coupons WHERE id = ?', [id]);
    if (!row) throw err('Coupon not found', 404);
    const fields = {};
    if (data.code !== undefined) {
      const code = normalize(data.code);
      if (!/^[A-Z0-9-]{3,40}$/.test(code)) throw err('Codes use 3 to 40 letters, numbers or dashes');
      if (code !== row.code) {
        const [dup] = await db.query('SELECT id FROM coupons WHERE code = ? AND id <> ?', [code, id]);
        if (dup) throw err(`The code ${code} already exists`, 409);
        fields.code = code;
      }
    }
    if (data.product_id !== undefined) {
      if (data.product_id) {
        const [p] = await db.query('SELECT id FROM products WHERE id = ? AND deleted_at IS NULL', [data.product_id]);
        if (!p) throw err('That product does not exist');
      }
      fields.product_id = data.product_id || null;
    }
    if (data.is_active !== undefined) fields.is_active = data.is_active ? 1 : 0;
    if (data.description !== undefined) fields.description = data.description || null;
    if (data.percent_off !== undefined) fields.percent_off = Math.min(100, Math.max(0, Number(data.percent_off) || 0));
    if (data.max_units !== undefined) fields.max_units = data.max_units || null;
    if (data.free_shipping !== undefined) fields.free_shipping = data.free_shipping ? 1 : 0;
    if (data.max_uses !== undefined) fields.max_uses = data.max_uses || null;
    if (data.per_phone !== undefined) fields.per_phone = data.per_phone || null;
    if (data.starts_at !== undefined) fields.starts_at = data.starts_at || null;
    if (data.ends_at !== undefined) fields.ends_at = data.ends_at || null;
    if (!Object.keys(fields).length) return { success: true };
    await db.query(`UPDATE coupons SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(fields), id]);
    await loggerService.logAction({
      userId: user?.id, userEmail: user?.email, action: 'UPDATE_COUPON', category: 'settings',
      targetType: 'coupon', targetId: id, targetLabel: row.code, req,
    });
    return { success: true };
  }

  /** Delete an unused coupon; a used one is switched off instead, so its history stays. */
  async remove(id, user, req) {
    await ensureSchema();
    const [row] = await db.query('SELECT id, code FROM coupons WHERE id = ?', [id]);
    if (!row) throw err('Coupon not found', 404);
    const [used] = await db.query('SELECT COUNT(*) AS n FROM coupon_redemptions WHERE coupon_id = ?', [id]);
    if (Number(used.n) > 0) await db.query('UPDATE coupons SET is_active = 0 WHERE id = ?', [id]);
    else await db.query('DELETE FROM coupons WHERE id = ?', [id]);
    await loggerService.logAction({
      userId: user?.id, userEmail: user?.email, action: Number(used.n) > 0 ? 'DEACTIVATE_COUPON' : 'DELETE_COUPON', category: 'settings',
      targetType: 'coupon', targetId: id, targetLabel: row.code, req,
    });
    return { success: true, deactivated: Number(used.n) > 0 };
  }
}

module.exports = new CouponService();
module.exports.ensureSchema = ensureSchema;
