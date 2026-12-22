/**
 * Admin "Forgot password": a one-time reset link emailed to the account's own address.
 *
 * - The link is valid for 30 minutes and works once. Only a SHA-256 hash of the token is stored.
 * - Asking for a link never reveals whether an email has an account (the reply is always the same).
 * - At most one email per account every 2 minutes, and 5 requests per IP every 15 minutes.
 * - Setting a new password signs the account out everywhere and clears the login lock for that IP.
 * - Disabled accounts get no link (re-enable them from another admin account).
 */
const crypto = require('crypto');
const db = require('../config/db');
const { redis } = require('../config/redis');
const logger = require('../config/winston');
const mail = require('./mail.service');
const layout = require('./email-layout');
const { hashPassword } = require('../utils/password');
const loggerService = require('./logger.service');
const config = require('../config/env');

const TTL_MIN = 30;
const sha = (t) => crypto.createHash('sha256').update(String(t)).digest('hex');
const ipOf = (req) => req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.ip;

/** Where the admin panel lives: ADMIN_URL, else the admin origin in CORS_ORIGIN, else admin.alaynaas.com */
function adminUrl() {
  if (process.env.ADMIN_URL) return process.env.ADMIN_URL.replace(/\/$/, '');
  const fromCors = (config.cors?.origin || []).find((o) => /admin/i.test(o) && /^https:/i.test(o));
  return (fromCors || 'https://admin.alaynaas.com').replace(/\/$/, '');
}

let tableReady = null;
function ensureTable() {
  if (!tableReady) {
    tableReady = db.query(`CREATE TABLE IF NOT EXISTS admin_password_resets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token_hash CHAR(64) NOT NULL,
      expires_at DATETIME NOT NULL,
      used_at DATETIME NULL,
      request_ip VARCHAR(64) NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY uq_token (token_hash),
      KEY idx_user (user_id)
    )`).catch((e) => { tableReady = null; throw e; });
  }
  return tableReady;
}

/** Simple per-IP counter in Redis; fails open if Redis is unavailable. */
async function ipAllowed(req, max, minutes) {
  const key = `ratelimit:adminreset:${ipOf(req)}`;
  try {
    const n = await redis.incr(key);
    if (n === 1) await redis.expire(key, minutes * 60);
    return n <= max;
  } catch { return true; }
}

async function requestReset(email, req) {
  if (!(await ipAllowed(req, 5, 15))) {
    throw Object.assign(new Error('Too many requests. Please try again in 15 minutes.'), { statusCode: 429 });
  }
  await ensureTable();
  const [user] = await db.query('SELECT id, full_name, email, is_active FROM users WHERE email = ?', [String(email).trim()]);
  if (!user || !user.is_active) {
    logger.info(`[admin-reset] request for unknown or disabled email from ${ipOf(req)}`);
    return; // same reply either way
  }
  const [recent] = await db.query(
    'SELECT id FROM admin_password_resets WHERE user_id = ? AND created_at > DATE_SUB(UTC_TIMESTAMP(), INTERVAL 2 MINUTE)',
    [user.id],
  );
  if (recent) return;

  const raw = crypto.randomBytes(32).toString('hex');
  await db.query(
    'INSERT INTO admin_password_resets (user_id, token_hash, expires_at, request_ip, created_at) VALUES (?, ?, DATE_ADD(UTC_TIMESTAMP(), INTERVAL ? MINUTE), ?, UTC_TIMESTAMP())',
    [user.id, sha(raw), TTL_MIN, ipOf(req)],
  );
  const link = `${adminUrl()}/reset-password?token=${raw}`;
  const msg = layout.simple({
    title: 'Reset your admin password',
    paragraphs: [
      `Hello ${user.full_name || ''}`.trim() + ',',
      'Someone (hopefully you) asked to reset the password for your ALAYNAA’S admin account.',
      `This link works once and expires in ${TTL_MIN} minutes.`,
    ],
    cta: { href: link, label: 'Set a new password' },
    closing: 'If you did not ask for this, ignore this email. Your password stays the same.',
  });
  await mail.later(() => mail.send({ to: user.email, subject: 'Reset your admin password', ...msg }));
  await loggerService.logAction({
    userId: user.id, userEmail: user.email, action: 'PASSWORD_RESET_REQUESTED', category: 'auth',
    status: 'success', severity: 'info', details: {}, req,
  });
}

async function resetPassword(token, password, req) {
  await ensureTable();
  const [row] = await db.query(
    `SELECT r.id, r.user_id, u.email, u.is_active FROM admin_password_resets r JOIN users u ON u.id = r.user_id
     WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > UTC_TIMESTAMP()`,
    [sha(token)],
  );
  if (!row || !row.is_active) {
    throw Object.assign(new Error('This link has expired or was already used. Ask for a new one.'), { statusCode: 400 });
  }
  await db.query('UPDATE users SET password_hash = ? WHERE id = ?', [await hashPassword(password), row.user_id]);
  await db.query('UPDATE admin_password_resets SET used_at = UTC_TIMESTAMP() WHERE user_id = ? AND used_at IS NULL', [row.user_id]);
  // Sign out every existing session for this account
  await db.query('DELETE FROM user_sessions WHERE user_id = ?', [row.user_id]).catch(() => {});
  // Clear the login lock for the person resetting, so they can sign in straight away
  await redis.del(`ratelimit:login:${ipOf(req)}`).catch(() => {});
  await loggerService.logAction({
    userId: row.user_id, userEmail: row.email, action: 'PASSWORD_RESET', category: 'auth',
    status: 'success', severity: 'warning', details: {}, req,
  });
}

module.exports = { requestReset, resetPassword };
