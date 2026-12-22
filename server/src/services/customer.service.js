/**
 * CustomerService: storefront customer accounts (www.alaynaas.com/account).
 *
 * - Sign up / sign in with email + password (bcrypt). Sessions are JWTs signed with a key derived from,
 *   but different to, the admin key, so a customer token can never be accepted by the admin API.
 * - token_version is bumped on password change/reset, which signs out every other device.
 * - Email verification and password reset use single-use random tokens (only their SHA-256 is stored).
 * - Orders: those placed while signed in (orders.customer_id), plus guest orders with the same email
 *   once that email is verified (so nobody can see someone else's orders by signing up with their email).
 * - Order view (also used by the public "Track your order" page): items, totals, address, payment,
 *   tracking, a status timeline, and the order notes the team marked "Visible to customer".
 *
 * Tables are created on first use: no manual migration.
 */
const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcryptjs');
const db = require('../config/db');
const config = require('../config/env');
const mail = require('./mail.service');
const layout = require('./email-layout');
const { ensureCustomerLang } = require('./schema-columns');

const err = (message, statusCode = 400, code) => Object.assign(new Error(message), { statusCode, code });
const sha = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
const SESSION_KEY = crypto.createHmac('sha256', String(config.jwt.accessSecret)).update('alaynaas-customer-session-v1').digest('hex');
const SESSION_DAYS = 30;
let DUMMY_HASH = null; // compared against when an email has no account
const phoneKey = (p) => String(p || '').replace(/\D/g, '').slice(-9);

let ready = null;
function ensureSchema() {
  if (!ready) {
    ready = (async () => {
      await db.query(`
        CREATE TABLE IF NOT EXISTS customers (
          id INT AUTO_INCREMENT PRIMARY KEY,
          name VARCHAR(150) NOT NULL,
          email VARCHAR(150) NOT NULL UNIQUE,
          phone VARCHAR(30) NULL,
          password_hash VARCHAR(100) NOT NULL,
          email_verified_at DATETIME NULL,
          token_version INT NOT NULL DEFAULT 0,
          last_login_at DATETIME NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      await db.query(`
        CREATE TABLE IF NOT EXISTS customer_addresses (
          id INT AUTO_INCREMENT PRIMARY KEY,
          customer_id INT NOT NULL,
          label VARCHAR(60) NULL,
          name VARCHAR(150) NOT NULL,
          phone VARCHAR(30) NULL,
          emirate TINYINT NOT NULL DEFAULT 1,
          line VARCHAR(500) NOT NULL,
          is_default TINYINT(1) NOT NULL DEFAULT 0,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_caddr_customer (customer_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
      await db.query(`
        CREATE TABLE IF NOT EXISTS customer_tokens (
          id INT AUTO_INCREMENT PRIMARY KEY,
          customer_id INT NOT NULL,
          purpose VARCHAR(10) NOT NULL,
          token_hash CHAR(64) NOT NULL UNIQUE,
          expires_at DATETIME NOT NULL,
          used_at DATETIME NULL,
          created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          INDEX idx_ctok_customer (customer_id)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

/* ───────── Sessions ───────── */

function sign(c) {
  return jwt.sign({ sub: c.id, tv: c.token_version, typ: 'customer' }, SESSION_KEY, { expiresIn: `${SESSION_DAYS}d` });
}

/** Customer from a Bearer token, or null. Rejects tokens from before a password change. */
async function fromToken(token) {
  if (!token) return null;
  let p;
  try { p = jwt.verify(token, SESSION_KEY); } catch { return null; }
  if (p.typ !== 'customer') return null;
  await ensureSchema();
  const [c] = await db.query('SELECT * FROM customers WHERE id = ?', [p.sub]);
  if (!c || c.token_version !== p.tv) return null;
  return c;
}

const profile = (c) => ({
  id: c.id, name: c.name, email: c.email, phone: c.phone || '',
  email_verified: Boolean(c.email_verified_at), created_at: c.created_at,
});
const session = (c) => ({ token: sign(c), user: profile(c) });

/* ───────── Emails ───────── */

async function makeToken(customerId, purpose, hours) {
  const raw = crypto.randomBytes(32).toString('hex');
  await db.query(
    'INSERT INTO customer_tokens (customer_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? HOUR))',
    [customerId, purpose, sha(raw), hours]
  );
  return raw;
}

async function useToken(raw, purpose) {
  if (!/^[a-f0-9]{64}$/.test(String(raw || ''))) throw err('This link is not valid. Please request a new one.');
  const [t] = await db.query(
    'SELECT * FROM customer_tokens WHERE token_hash = ? AND purpose = ? AND used_at IS NULL AND expires_at > UTC_TIMESTAMP()',
    [sha(raw), purpose]
  );
  if (!t) throw err('This link has expired or was already used. Please request a new one.');
  await db.query('UPDATE customer_tokens SET used_at = UTC_TIMESTAMP() WHERE id = ?', [t.id]);
  return t.customer_id;
}

/** Account email wording, English and Arabic. */
const ACCOUNT_COPY = {
  verify: {
    en: (first) => ({
      subject: 'Confirm your email for ALAYNAA’S', title: 'Confirm your email',
      paragraphs: [`Dear ${first},`, 'Welcome to ALAYNAA’S. Please confirm your email address. It keeps your account secure and lets us show every order you have placed with this email.'],
      label: 'Confirm my email', closing: 'If you did not create an account, you can ignore this email.',
    }),
    ar: (first) => ({
      subject: 'تأكيد بريدك الإلكتروني لدى ALAYNAA’S', title: 'تأكيد بريدك الإلكتروني',
      paragraphs: [`مرحباً ${first}،`, 'أهلاً بك في ALAYNAA’S. يرجى تأكيد بريدك الإلكتروني، فهذا يحمي حسابك ويتيح لنا عرض جميع الطلبات التي أجريتها بهذا البريد.'],
      label: 'تأكيد بريدي الإلكتروني', closing: 'إذا لم تقم بإنشاء حساب، يمكنك تجاهل هذه الرسالة.',
    }),
  },
  reset: {
    en: (first) => ({
      subject: 'Reset your ALAYNAA’S password', title: 'Reset your password',
      paragraphs: [`Dear ${first},`, 'We received a request to reset the password for your ALAYNAA’S account. The link below works for one hour.'],
      label: 'Choose a new password', closing: 'If you did not ask for this, you can ignore this email. Your password stays the same.',
    }),
    ar: (first) => ({
      subject: 'إعادة تعيين كلمة المرور لدى ALAYNAA’S', title: 'إعادة تعيين كلمة المرور',
      paragraphs: [`مرحباً ${first}،`, 'وصلنا طلب لإعادة تعيين كلمة المرور لحسابك لدى ALAYNAA’S. الرابط أدناه صالح لمدة ساعة واحدة.'],
      label: 'اختيار كلمة مرور جديدة', closing: 'إذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة وستبقى كلمة المرور كما هي.',
    }),
  },
};

/** Send the confirm-email or reset-password email, in the customer's language. */
function sendAccountEmail(c, kind, lang) {
  return mail.later(async () => {
    const raw = await makeToken(c.id, kind, kind === 'verify' ? 24 * 7 : 1);
    const { replyTo } = await mail.loadConfig();
    const L = (lang || c.lang) === 'ar' ? 'ar' : 'en';
    const copy = ACCOUNT_COPY[kind][L](String(c.name).trim().split(/\s+/)[0]);
    const msg = layout.simple({
      title: copy.title, paragraphs: copy.paragraphs, closing: copy.closing, support: replyTo, lang: L,
      cta: { href: `${layout.SITE}${L === 'ar' ? '/ar' : ''}/account?${kind}=${raw}`, label: copy.label },
    });
    await mail.send({ to: c.email, subject: copy.subject, ...msg });
  });
}
const sendVerifyEmail = (c, lang) => sendAccountEmail(c, 'verify', lang);
const sendResetEmail = (c, lang) => sendAccountEmail(c, 'reset', lang);

/** Guest orders with the customer's (verified) email become theirs. */
async function linkGuestOrders(c) {
  if (!c.email_verified_at) return;
  await db.query('UPDATE orders SET customer_id = ? WHERE customer_id IS NULL AND LOWER(customer_email) = ?', [c.id, c.email.toLowerCase()]);
}

/* ───────── Order view (account + public tracking) ───────── */

const TIMELINE_HIDE = /^(Tracking assigned:|Order placed via)/i;

async function orderView(o) {
  const items = await db.query(
    `SELECT oi.product_id, oi.product_name, oi.product_name_ar, oi.size_name, oi.image_url, oi.unit_price, oi.quantity, oi.line_total, oi.bundle_items_snapshot, p.slug
       FROM order_items oi LEFT JOIN products p ON p.id = oi.product_id WHERE oi.order_id = ? ORDER BY oi.id`,
    [o.id]
  );
  const history = await db.query(
    'SELECT new_status, notes, notified_customer, created_at FROM order_status_history WHERE order_id = ? ORDER BY created_at, id',
    [o.id]
  );
  const notes = await db.query(
    'SELECT note, created_at FROM order_notes WHERE order_id = ? AND is_customer_visible = 1 ORDER BY created_at, id',
    [o.id]
  );
  let address = o.shipping_address;
  if (typeof address === 'string') { try { address = JSON.parse(address); } catch { address = {}; } }
  const coupon = /\[Coupon ([A-Z0-9-]+)/.exec(o.customer_notes || '');
  return {
    order_number: o.order_number,
    created_at: o.created_at,
    status: o.status,
    payment_status: o.payment_status,
    payment_method: o.payment_method,
    currency: o.currency_code,
    subtotal: Number(o.subtotal), shipping_fee: Number(o.shipping_fee), discount: Number(o.discount_amount),
    tax: Number(o.tax_amount), tax_percentage: Number(o.tax_percentage), total: Number(o.total_amount),
    paid: Number(o.total_paid), refunded: Number(o.total_refunded),
    coupon: coupon ? coupon[1] : null,
    tracking: (o.shipping_carrier || o.tracking_number || o.tracking_url || o.estimated_delivery_date) ? {
      carrier: o.shipping_carrier, number: o.tracking_number, url: o.tracking_url, eta: o.estimated_delivery_date,
    } : null,
    dispatched_at: o.dispatched_at, delivered_at: o.delivered_at,
    address: address ? {
      name: address.recipient_name, phone: address.phone, line: address.address_line1, line2: address.address_line2,
      city: address.city, emirate: address.state_province_emirate, instructions: address.delivery_instructions,
    } : null,
    items: items.map((i) => ({
      product_id: i.product_id, slug: i.slug, name: i.product_name, name_ar: i.product_name_ar, size: i.size_name,
      image: i.image_url, price: Number(i.unit_price), qty: i.quantity, total: Number(i.line_total),
      // what is inside a set: chosen perfumes and box (build-your-own sets)
      contents: (() => { let x = i.bundle_items_snapshot; if (typeof x === 'string') { try { x = JSON.parse(x); } catch { x = null; } } return Array.isArray(x) ? x.map((c) => ({ name: c.name, name_ar: c.name_ar, size: c.size, qty: Number(c.quantity) || 1, box: !!c.box })) : undefined; })(),
    })),
    timeline: history.map((h) => ({
      status: h.new_status, at: h.created_at,
      note: h.notified_customer && h.notes && !TIMELINE_HIDE.test(h.notes) ? h.notes : null,
    })),
    notes: notes.map((n) => ({ note: n.note, at: n.created_at })),
  };
}

const ORDER_COLS = 'o.*';

class CustomerService {
  async fromToken(token) { return fromToken(token); }

  async register({ name, email, password, phone, lang }) {
    await ensureSchema();
    await ensureCustomerLang().catch(() => {});
    const e = String(email).trim().toLowerCase();
    const [dup] = await db.query('SELECT id FROM customers WHERE email = ?', [e]);
    if (dup) throw err('An account with this email already exists. Sign in, or reset your password.', 409, 'EMAIL_TAKEN');
    const id = await db.insert('customers', {
      name: String(name).trim(), email: e, phone: phone ? String(phone).trim() : null,
      password_hash: await bcrypt.hash(password, 11), last_login_at: new Date(),
      ...(lang === 'ar' ? { lang: 'ar' } : {}),
    });
    const [c] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    await sendVerifyEmail(c);
    return session(c);
  }

  async login({ email, password }) {
    await ensureSchema();
    const [c] = await db.query('SELECT * FROM customers WHERE email = ?', [String(email).trim().toLowerCase()]);
    // Compare even when the account is missing, so response time does not reveal which emails exist
    if (!DUMMY_HASH) DUMMY_HASH = await bcrypt.hash(crypto.randomBytes(16).toString('hex'), 11);
    const ok = await bcrypt.compare(password, c ? c.password_hash : DUMMY_HASH);
    if (!c || !ok) throw err('Email or password is incorrect.', 401);
    await db.query('UPDATE customers SET last_login_at = UTC_TIMESTAMP() WHERE id = ?', [c.id]);
    return session(c);
  }

  async forgot({ email, lang }) {
    await ensureSchema();
    const [c] = await db.query('SELECT * FROM customers WHERE email = ?', [String(email).trim().toLowerCase()]);
    if (c) await sendResetEmail(c, lang);
    return { sent: true }; // same answer either way
  }

  async reset({ token, password }) {
    await ensureSchema();
    const id = await useToken(token, 'reset');
    // The link was opened from their inbox, so the email is proven too
    await db.query(
      'UPDATE customers SET password_hash = ?, token_version = token_version + 1, email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()), last_login_at = UTC_TIMESTAMP() WHERE id = ?',
      [await bcrypt.hash(password, 11), id]
    );
    await db.query("UPDATE customer_tokens SET used_at = UTC_TIMESTAMP() WHERE customer_id = ? AND purpose = 'reset' AND used_at IS NULL", [id]);
    const [c] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    await linkGuestOrders(c);
    return session(c);
  }

  async verify({ token }) {
    await ensureSchema();
    const id = await useToken(token, 'verify');
    await db.query('UPDATE customers SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = ?', [id]);
    const [c] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    await linkGuestOrders(c);
    return { verified: true, user: profile(c) };
  }

  async resendVerify(c) {
    if (c.email_verified_at) return { verified: true };
    const [recent] = await db.query(
      "SELECT id FROM customer_tokens WHERE customer_id = ? AND purpose = 'verify' AND created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 MINUTE)",
      [c.id]
    );
    if (recent) throw err('We just sent one. Please check your inbox, or try again in two minutes.', 429);
    await sendVerifyEmail(c);
    return { sent: true };
  }

  me(c) { return profile(c); }

  async updateMe(c, { name, phone }) {
    const fields = {};
    if (name !== undefined) fields.name = String(name).trim();
    if (phone !== undefined) fields.phone = String(phone).trim() || null;
    if (Object.keys(fields).length) {
      await db.query(`UPDATE customers SET ${Object.keys(fields).map((k) => `${k} = ?`).join(', ')} WHERE id = ?`, [...Object.values(fields), c.id]);
    }
    const [fresh] = await db.query('SELECT * FROM customers WHERE id = ?', [c.id]);
    return profile(fresh);
  }

  async changePassword(c, { current_password, new_password }) {
    if (!(await bcrypt.compare(current_password, c.password_hash))) throw err('Your current password is not correct.', 400, 'BAD_PASSWORD');
    await db.query('UPDATE customers SET password_hash = ?, token_version = token_version + 1 WHERE id = ?', [await bcrypt.hash(new_password, 11), c.id]);
    const [fresh] = await db.query('SELECT * FROM customers WHERE id = ?', [c.id]);
    return session(fresh); // this device stays signed in; others are signed out
  }

  /* Addresses */
  async addresses(c) {
    const rows = await db.query('SELECT id, label, name, phone, emirate, line, is_default FROM customer_addresses WHERE customer_id = ? ORDER BY is_default DESC, id', [c.id]);
    return rows.map((r) => ({ ...r, is_default: Boolean(r.is_default) }));
  }

  async saveAddress(c, id, data) {
    const [{ n }] = await db.query('SELECT COUNT(*) AS n FROM customer_addresses WHERE customer_id = ?', [c.id]);
    if (!id && Number(n) >= 10) throw err('You can save up to 10 addresses.');
    const row = {
      label: data.label ? String(data.label).trim() : null, name: String(data.name).trim(), phone: data.phone ? String(data.phone).trim() : null,
      emirate: Number(data.emirate) || 0, line: String(data.line).trim(),
    };
    let addrId = id;
    if (id) {
      const [own] = await db.query('SELECT id FROM customer_addresses WHERE id = ? AND customer_id = ?', [id, c.id]);
      if (!own) throw err('Address not found', 404);
      await db.query('UPDATE customer_addresses SET label = ?, name = ?, phone = ?, emirate = ?, line = ? WHERE id = ?', [row.label, row.name, row.phone, row.emirate, row.line, id]);
    } else {
      addrId = await db.insert('customer_addresses', { ...row, customer_id: c.id });
    }
    if (data.is_default || Number(n) === 0) await this.makeDefault(c, addrId);
    return this.addresses(c);
  }

  async makeDefault(c, id) {
    const [own] = await db.query('SELECT id FROM customer_addresses WHERE id = ? AND customer_id = ?', [id, c.id]);
    if (!own) throw err('Address not found', 404);
    await db.query('UPDATE customer_addresses SET is_default = (id = ?) WHERE customer_id = ?', [id, c.id]);
    return this.addresses(c);
  }

  async deleteAddress(c, id) {
    const [own] = await db.query('SELECT id, is_default FROM customer_addresses WHERE id = ? AND customer_id = ?', [id, c.id]);
    if (!own) throw err('Address not found', 404);
    await db.query('DELETE FROM customer_addresses WHERE id = ?', [id]);
    if (own.is_default) {
      const [next] = await db.query('SELECT id FROM customer_addresses WHERE customer_id = ? ORDER BY id LIMIT 1', [c.id]);
      if (next) await db.query('UPDATE customer_addresses SET is_default = 1 WHERE id = ?', [next.id]);
    }
    return this.addresses(c);
  }

  /* Orders */
  async orders(c) {
    await linkGuestOrders(c);
    const rows = await db.query(
      `SELECT o.id, o.order_number, o.created_at, o.status, o.payment_status, o.payment_method, o.total_amount, o.currency_code
         FROM orders o WHERE o.customer_id = ? AND o.deleted_at IS NULL ORDER BY o.created_at DESC, o.id DESC LIMIT 100`,
      [c.id]
    );
    if (!rows.length) return [];
    const items = await db.query(
      `SELECT order_id, product_id, product_name, product_name_ar, size_name, image_url, quantity, unit_price FROM order_items
        WHERE order_id IN (${rows.map(() => '?').join(',')}) ORDER BY id`,
      rows.map((r) => r.id)
    );
    return rows.map((r) => ({
      order_number: r.order_number, created_at: r.created_at, status: r.status, payment_status: r.payment_status,
      payment_method: r.payment_method, total: Number(r.total_amount), currency: r.currency_code,
      items: items.filter((i) => i.order_id === r.id).map((i) => ({
        product_id: i.product_id, name: i.product_name, name_ar: i.product_name_ar, size: i.size_name, image: i.image_url, qty: i.quantity, price: Number(i.unit_price),
      })),
    }));
  }

  async order(c, number) {
    await linkGuestOrders(c);
    const [o] = await db.query(`SELECT ${ORDER_COLS} FROM orders o WHERE o.order_number = ? AND o.customer_id = ? AND o.deleted_at IS NULL`, [number, c.id]);
    if (!o) throw err('Order not found', 404);
    return orderView(o);
  }

  /* ───────── Admin > Customers ───────── */

  /**
   * Orders "of" a customer for the admin: linked to the account, or placed as a guest with the same email
   * (the admin can see both; the customer only sees guest orders once the email is verified).
   */
  static ownOrdersSql(alias = 'o') {
    return `(${alias}.customer_id = c.id OR (${alias}.customer_id IS NULL AND LOWER(${alias}.customer_email) = c.email)) AND ${alias}.deleted_at IS NULL`;
  }

  async adminList({ q = '', page = 1, limit = 25 } = {}) {
    await ensureSchema();
    const lim = Math.min(100, Math.max(1, parseInt(limit, 10) || 25));
    const off = (Math.max(1, parseInt(page, 10) || 1) - 1) * lim;
    const term = String(q || '').trim();
    const where = term ? 'WHERE (c.name LIKE ? OR c.email LIKE ? OR c.phone LIKE ?)' : '';
    const params = term ? [`%${term}%`, `%${term}%`, `%${term}%`] : [];
    const own = CustomerService.ownOrdersSql();
    const rows = await db.query(
      `SELECT c.id, c.name, c.email, c.phone, c.email_verified_at, c.last_login_at, c.created_at,
         (SELECT COUNT(*) FROM orders o WHERE ${own}) AS orders,
         (SELECT COALESCE(SUM(o.total_amount), 0) FROM orders o WHERE ${own} AND o.status NOT IN ('cancelled','refunded','returned','failed')) AS spent,
         (SELECT MAX(o.created_at) FROM orders o WHERE ${own}) AS last_order_at
       FROM customers c ${where} ORDER BY c.created_at DESC, c.id DESC LIMIT ${lim} OFFSET ${off}`,
      params
    );
    const [{ total }] = await db.query(`SELECT COUNT(*) AS total FROM customers c ${where}`, params);
    const [stats] = await db.query(
      `SELECT COUNT(*) AS accounts, SUM(email_verified_at IS NOT NULL) AS verified,
         SUM(created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL 30 DAY)) AS new30
       FROM customers`
    );
    return {
      customers: rows.map((r) => ({
        id: r.id, name: r.name, email: r.email, phone: r.phone, email_verified: Boolean(r.email_verified_at),
        last_login_at: r.last_login_at, created_at: r.created_at, orders: Number(r.orders), spent: Number(r.spent), last_order_at: r.last_order_at,
      })),
      total: Number(total), limit: lim,
      stats: { accounts: Number(stats.accounts || 0), verified: Number(stats.verified || 0), new30: Number(stats.new30 || 0) },
    };
  }

  async adminGet(id) {
    await ensureSchema();
    const [c] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    if (!c) throw err('Customer not found', 404);
    const orders = await db.query(
      `SELECT o.id, o.order_number, o.created_at, o.status, o.payment_status, o.total_amount, o.currency_code, o.customer_id
         FROM orders o, (SELECT ? AS id, ? AS email) c WHERE ${CustomerService.ownOrdersSql()} ORDER BY o.created_at DESC LIMIT 200`,
      [c.id, c.email.toLowerCase()]
    );
    return {
      ...profile(c),
      email_verified_at: c.email_verified_at,
      last_login_at: c.last_login_at,
      addresses: await this.addresses(c),
      orders: orders.map((o) => ({
        id: o.id, order_number: o.order_number, created_at: o.created_at, status: o.status, payment_status: o.payment_status,
        total: Number(o.total_amount), currency: o.currency_code, linked: o.customer_id === c.id,
      })),
    };
  }

  /** The team confirms the email by hand (e.g. the customer showed it to us). Guest orders join the account. */
  async adminVerify(id) {
    const [c] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    if (!c) throw err('Customer not found', 404);
    await db.query('UPDATE customers SET email_verified_at = COALESCE(email_verified_at, UTC_TIMESTAMP()) WHERE id = ?', [id]);
    const [fresh] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    await linkGuestOrders(fresh);
    return { verified: true };
  }

  /** Email the customer a password reset link (the team never sees or sets passwords). */
  async adminSendReset(id) {
    const [c] = await db.query('SELECT * FROM customers WHERE id = ?', [id]);
    if (!c) throw err('Customer not found', 404);
    await sendResetEmail(c);
    return { sent: true, email: c.email };
  }

  /** Delete the account. Orders stay (they are the store's records) and are simply unlinked. */
  async adminDelete(id) {
    const [c] = await db.query('SELECT id, email FROM customers WHERE id = ?', [id]);
    if (!c) throw err('Customer not found', 404);
    await db.query('UPDATE orders SET customer_id = NULL WHERE customer_id = ?', [id]);
    await db.query('DELETE FROM customer_addresses WHERE customer_id = ?', [id]);
    await db.query('DELETE FROM customer_tokens WHERE customer_id = ?', [id]);
    await db.query('DELETE FROM customers WHERE id = ?', [id]);
    return { deleted: true, email: c.email };
  }

  /** Public tracking: order number + the email or phone number used on the order. */
  async track({ order_number, contact }) {
    const num = String(order_number).trim().toUpperCase().replace(/^#/, '');
    const [o] = await db.query('SELECT o.* FROM orders o WHERE o.order_number = ? AND o.deleted_at IS NULL', [num]);
    const v = String(contact).trim().toLowerCase();
    const match = o && (
      (v.includes('@') && String(o.customer_email).toLowerCase() === v)
      || (!v.includes('@') && phoneKey(v).length >= 7 && phoneKey(o.customer_phone) === phoneKey(v))
    );
    if (!match) throw err('We could not find an order with these details. Please check the order number and the email or phone number used at checkout.', 404);
    return orderView(o);
  }
}

module.exports = new CustomerService();
module.exports.ensureSchema = ensureSchema;
