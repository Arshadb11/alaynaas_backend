/**
 * MailService: sends email through the SMTP account in Admin > Settings > Email.
 *
 * Works with any SMTP provider (Resend, Brevo, Mailgun, Zoho, Google Workspace…).
 * If SMTP is not filled in, sending is skipped and logged, so checkout never fails because of email.
 */
const nodemailer = require('nodemailer');
const db = require('../config/db');
const logger = require('../config/winston');

const KEYS = ['smtp_host', 'smtp_port', 'smtp_secure', 'smtp_user', 'smtp_password', 'smtp_from_email', 'smtp_from_name', 'support_email'];

async function loadConfig() {
  const rows = await db.query(`SELECT \`key\`, \`value\` FROM system_settings WHERE \`key\` IN (${KEYS.map(() => '?').join(',')})`, KEYS);
  const s = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  const port = Number(s.smtp_port) || 587;
  return {
    host: (s.smtp_host || '').trim(),
    port,
    secure: s.smtp_secure === 'true' || s.smtp_secure === '1' || port === 465,
    user: (s.smtp_user || '').trim(),
    pass: s.smtp_password || '',
    fromEmail: (s.smtp_from_email || '').trim(),
    fromName: (s.smtp_from_name || "ALAYNAA'S").trim(),
    replyTo: (s.support_email || '').trim() || undefined,
  };
}

const ready = (c) => Boolean(c.host && c.user && c.pass && c.fromEmail);

/**
 * Send one email. Returns { sent: true } or { sent: false, reason }.
 * Throws only when `strict` is set (used by the admin "Send test email" button).
 */
async function send({ to, subject, html, text, bcc, replyTo }, { strict = false } = {}) {
  const c = await loadConfig();
  if (!ready(c)) {
    const reason = 'Email is not set up (Admin > Settings > Email)';
    if (strict) throw Object.assign(new Error(reason), { statusCode: 400 });
    logger.warn(`[mail] skipped "${subject}" to ${to}: ${reason}`);
    return { sent: false, reason };
  }
  const transport = nodemailer.createTransport({
    host: c.host, port: c.port, secure: c.secure,
    auth: { user: c.user, pass: c.pass },
    connectionTimeout: 7000, greetingTimeout: 7000, socketTimeout: 10000,
  });
  try {
    await transport.sendMail({ from: { name: c.fromName, address: c.fromEmail }, replyTo: replyTo || c.replyTo, to, bcc, subject, html, text });
    logger.info(`[mail] sent "${subject}" to ${to}`);
    return { sent: true };
  } catch (e) {
    logger.error(`[mail] failed "${subject}" to ${to}: ${e.message}`);
    if (strict) throw Object.assign(new Error(`Could not send: ${e.message}`), { statusCode: 400 });
    return { sent: false, reason: e.message };
  }
}

/**
 * Run an email task safely: errors are logged, never thrown, and it gives up after 15 seconds.
 * Callers AWAIT it before replying. On Vercel the function can be paused as soon as the reply is
 * sent, so email started "after the response" may never go out (that is how reset emails got lost).
 */
function later(task) {
  const work = Promise.resolve().then(task).catch((e) => logger.error(`[mail] task failed: ${e.message}`));
  const cap = new Promise((resolve) => setTimeout(() => { logger.warn('[mail] task still running after 15s, continuing'); resolve(); }, 15000).unref?.());
  try { require('@vercel/functions').waitUntil(work); } catch { /* not on Vercel */ }
  return Promise.race([work, cap]);
}

module.exports = { send, later, loadConfig };
