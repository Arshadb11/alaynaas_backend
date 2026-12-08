/**
 * Order emails to customers: one design, with the full order details in every email.
 *
 *   placed     after checkout on the storefront (also a copy to the store's support email)
 *   confirmed, packed, shipped, delivered, cancelled, returned, refunded, on_hold
 *              when an admin changes the status with "Notify customer" ticked
 *
 * Statuses not listed in COPY (processing, pending_payment, failed) send nothing.
 * Email is always sent after the response (mail.later), so it never slows or breaks an order.
 */
const db = require('../config/db');
const mail = require('./mail.service');

const SITE = (process.env.STOREFRONT_URL || 'https://www.alaynaas.com').replace(/\/$/, '');
const GOLD = '#a57a12';
const INK = '#1d1a16';
const MUTED = '#7a7166';
const LINE = '#e8e0d2';
const PAPER = '#f7f3ec';

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
const num = (n) => Number(n) || 0;

/** Wording per email. {n} = order number. */
const COPY = {
  placed: {
    subject: 'Your order {n} is confirmed',
    title: 'Thank you for your order',
    body: 'Your order is confirmed and we are preparing it now. We will email you again when it is on its way.',
  },
  confirmed: {
    subject: 'Your order {n} is confirmed',
    title: 'Your order is confirmed',
    body: 'We are preparing your order now. We will email you again when it is on its way.',
  },
  packed: {
    subject: 'Your order {n} is packed',
    title: 'Your order is packed',
    body: 'Your order has been carefully packed and will be handed to our courier shortly.',
  },
  shipped: {
    subject: 'Your order {n} is on its way',
    title: 'Your order is on its way',
    body: 'Your order has left our atelier and is on its way to you.',
  },
  delivered: {
    subject: 'Your order {n} has been delivered',
    title: 'Your order has been delivered',
    body: 'We hope it brings you joy. If anything is not right, simply reply to this email.',
  },
  cancelled: {
    subject: 'Your order {n} has been cancelled',
    title: 'Your order has been cancelled',
    body: 'Your order has been cancelled. If you did not ask for this, or would like to place it again, simply reply to this email and we will help.',
  },
  returned: {
    subject: 'We have received your return for order {n}',
    title: 'Your return has been received',
    body: 'We have received the items you returned. If a refund is due, we will email you once it has been issued.',
  },
  refunded: {
    subject: 'Your refund for order {n}',
    title: 'Your refund has been issued',
    body: 'Your refund has been issued. Depending on your bank, it can take 5 to 10 working days to appear.',
  },
  on_hold: {
    subject: 'An update on your order {n}',
    title: 'Your order is on hold',
    body: 'Your order is briefly on hold while we check a detail. We will be in touch shortly, or simply reply to this email.',
  },
};

const PAYMENT_LABELS = {
  cash_on_delivery: 'Cash on delivery', credit_card: 'Card', apple_pay: 'Apple Pay', tabby: 'Tabby', tamara: 'Tamara',
  mada: 'Mada', knet: 'KNET', bank_transfer: 'Bank transfer', pos_terminal: 'Card in store',
};

async function loadOrder(orderId) {
  const [order] = await db.query('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return null;
  const items = await db.query(
    'SELECT product_name, size_name, image_url, unit_price, quantity, line_total, is_bundle FROM order_items WHERE order_id = ? ORDER BY id',
    [orderId]
  );
  let address = order.shipping_address;
  if (typeof address === 'string') { try { address = JSON.parse(address); } catch { address = null; } }
  return { order, items, address: address || {} };
}

function money(order, n) {
  const v = num(n);
  return `${esc(order.currency_code || 'AED')} ${v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
}

const showSize = (s) => s && !/^(standard|set|default|one size)$/i.test(String(s).trim());

function itemsHtml(order, items) {
  return items.map((i) => `
    <tr>
      <td style="padding:14px 0;border-bottom:1px solid ${LINE};width:64px;vertical-align:top">
        ${i.image_url ? `<img src="${esc(i.image_url)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;object-fit:cover;border-radius:6px;background:${PAPER}">` : ''}
      </td>
      <td style="padding:14px 12px;border-bottom:1px solid ${LINE};vertical-align:top;font-size:14px;color:${INK}">
        <div style="font-weight:600">${esc(i.product_name)}</div>
        <div style="color:${MUTED};font-size:12px;margin-top:3px">${showSize(i.size_name) ? `${esc(i.size_name)} &middot; ` : ''}Qty ${num(i.quantity)}</div>
      </td>
      <td style="padding:14px 0;border-bottom:1px solid ${LINE};vertical-align:top;text-align:right;font-size:14px;color:${INK};white-space:nowrap">${money(order, i.line_total)}</td>
    </tr>`).join('');
}

function totalsHtml(order) {
  const row = (label, value, strong) => `
    <tr>
      <td style="padding:5px 0;font-size:${strong ? 15 : 13}px;color:${strong ? INK : MUTED};${strong ? 'font-weight:700;' : ''}">${label}</td>
      <td style="padding:5px 0;font-size:${strong ? 15 : 13}px;color:${INK};text-align:right;${strong ? 'font-weight:700;' : ''}">${value}</td>
    </tr>`;
  const rows = [row('Subtotal', money(order, order.subtotal))];
  if (num(order.discount_amount) > 0) rows.push(row('Discount', `&minus;${money(order, order.discount_amount)}`));
  rows.push(row('Delivery', num(order.shipping_fee) > 0 ? money(order, order.shipping_fee) : 'Free'));
  if (num(order.tax_amount) > 0) rows.push(row(`VAT${num(order.tax_percentage) ? ` (${num(order.tax_percentage)}%)` : ''}`, money(order, order.tax_amount)));
  rows.push(`<tr><td colspan="2" style="border-top:1px solid ${LINE};padding-top:6px"></td></tr>`);
  rows.push(row('Total', money(order, order.total_amount), true));
  if (num(order.total_refunded) > 0) rows.push(row('Refunded', money(order, order.total_refunded)));
  return rows.join('');
}

function trackingHtml(order) {
  if (!order.shipping_carrier && !order.tracking_number && !order.estimated_delivery_date) return '';
  const eta = order.estimated_delivery_date ? new Date(order.estimated_delivery_date).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  return `
    <tr><td style="padding:0 32px 8px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};border-radius:8px">
        <tr><td style="padding:16px 18px;font-size:13px;color:${INK};line-height:1.7">
          ${order.shipping_carrier ? `<div><span style="color:${MUTED}">Courier</span>&nbsp; ${esc(order.shipping_carrier)}</div>` : ''}
          ${order.tracking_number ? `<div><span style="color:${MUTED}">Tracking number</span>&nbsp; ${esc(order.tracking_number)}</div>` : ''}
          ${eta ? `<div><span style="color:${MUTED}">Expected</span>&nbsp; ${esc(eta)}</div>` : ''}
          ${order.tracking_url ? `<div style="margin-top:10px"><a href="${esc(order.tracking_url)}" style="display:inline-block;background:${INK};color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-size:13px">Track your delivery</a></div>` : ''}
        </td></tr>
      </table>
    </td></tr>`;
}

function render(kind, { order, items, address, support = '', note = '' }) {
  const copy = COPY[kind];
  const first = String(order.customer_name || '').trim().split(/\s+/)[0] || 'there';
  const placedOn = new Date(order.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
  const cod = order.payment_method === 'cash_on_delivery';
  const due = num(order.total_amount) - num(order.total_paid);
  const payLine = cod && due > 0 && !['cancelled', 'refunded', 'returned', 'delivered'].includes(kind)
    ? `${PAYMENT_LABELS.cash_on_delivery}: ${money(order, due)} to pay when it arrives`
    : PAYMENT_LABELS[order.payment_method] || '';
  const addr = [address.address_line1, address.address_line2, address.city, address.state_province_emirate !== address.city ? address.state_province_emirate : null]
    .filter(Boolean).map(esc).join('<br>');

  const html = `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(copy.title)}</title></head>
<body style="margin:0;padding:0;background:${PAPER};-webkit-text-size-adjust:100%">
<div style="display:none;max-height:0;overflow:hidden">${esc(copy.body)}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER}">
<tr><td align="center" style="padding:28px 12px">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
    <tr><td align="center" style="padding:30px 32px 18px;border-bottom:1px solid ${LINE}">
      <a href="${SITE}" style="text-decoration:none"><img src="${SITE}/images/email-logo.png" width="220" height="49" alt="ALAYNAA&#8217;S" style="display:block;border:0;width:220px;height:auto;font-family:Georgia,serif;font-size:24px;letter-spacing:4px;color:${INK}"></a>
    </td></tr>
    <tr><td style="padding:30px 32px 8px">
      <div style="font-size:12px;letter-spacing:2px;color:${GOLD};text-transform:uppercase">Order ${esc(order.order_number)}</div>
      <h1 style="margin:8px 0 12px;font-family:Georgia,'Times New Roman',serif;font-weight:400;font-size:26px;line-height:1.25;color:${INK}">${esc(copy.title)}</h1>
      <p style="margin:0 0 6px;font-size:14px;line-height:1.7;color:${INK}">Dear ${esc(first)},</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.7;color:${INK}">${esc(copy.body)}</p>
      ${note ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="border-left:3px solid ${GOLD};background:${PAPER};padding:14px 16px;font-size:14px;line-height:1.7;color:${INK}"><div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${MUTED};margin-bottom:4px">A note from us</div>${esc(note).replace(/\n/g, '<br>')}</td></tr></table>` : ''}
    </td></tr>
    ${kind === 'shipped' ? trackingHtml(order) : ''}
    <tr><td style="padding:12px 32px 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemsHtml(order, items)}</table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">${totalsHtml(order)}</table>
    </td></tr>
    <tr><td style="padding:22px 32px 8px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td style="vertical-align:top;width:50%;padding-right:10px;font-size:13px;line-height:1.7;color:${INK}">
            <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${MUTED};margin-bottom:4px">Delivering to</div>
            ${esc(address.recipient_name || order.customer_name)}<br>${addr}<br>${esc(address.phone || order.customer_phone)}
          </td>
          <td style="vertical-align:top;width:50%;padding-left:10px;font-size:13px;line-height:1.7;color:${INK}">
            <div style="font-size:11px;letter-spacing:1.5px;text-transform:uppercase;color:${MUTED};margin-bottom:4px">Order details</div>
            Placed on ${esc(placedOn)}<br>${esc(payLine)}
          </td>
        </tr>
      </table>
    </td></tr>
    <tr><td style="padding:22px 32px 30px">
      <p style="margin:0;font-size:13px;line-height:1.7;color:${MUTED}">Questions about your order? Simply reply to this email, or write to us on WhatsApp from <a href="${SITE}/contact" style="color:${GOLD}">www.alaynaas.com/contact</a>.</p>
    </td></tr>
    <tr><td align="center" style="padding:18px 32px;border-top:1px solid ${LINE};font-size:11px;color:${MUTED};letter-spacing:1px">
      <a href="${SITE}" style="color:${MUTED};text-decoration:none">www.alaynaas.com</a>${support ? `<br><a href="mailto:${esc(support)}" style="color:${MUTED};text-decoration:none">${esc(support)}</a>` : ''}
    </td></tr>
  </table>
</td></tr>
</table>
</body></html>`;

  const text = [
    `${copy.title} (order ${order.order_number})`, '', `Dear ${first},`, copy.body, '',
    ...(note ? [`A note from us: ${note}`, ''] : []),
    ...items.map((i) => `${i.product_name}${showSize(i.size_name) ? ` (${i.size_name})` : ''} x${num(i.quantity)}  ${money(order, i.line_total)}`),
    '', `Total: ${money(order, order.total_amount)}`,
    kind === 'shipped' && order.tracking_number ? `Tracking: ${order.shipping_carrier || ''} ${order.tracking_number} ${order.tracking_url || ''}` : '',
    '', `Questions? Reply to this email or visit ${SITE}/contact`,
  ].filter((l) => l !== undefined).join('\n');

  return { subject: copy.subject.replace('{n}', order.order_number), html, text };
}

/** Customer-facing kinds; anything else is ignored. */
const KINDS = Object.keys(COPY);

/** Build and send now (awaitable). Returns the mail result, or { sent:false } when nothing applies. */
async function sendNow(orderId, kind, { to, note } = {}) {
  if (!KINDS.includes(kind)) return { sent: false, reason: `No email for "${kind}"` };
  const data = await loadOrder(orderId);
  if (!data) return { sent: false, reason: 'Order not found' };
  const email = to || data.order.customer_email;
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { sent: false, reason: 'No customer email' };
  const { replyTo } = await mail.loadConfig();
  const msg = render(kind, { ...data, support: replyTo, note: String(note || '').trim() });
  const result = await mail.send({ to: email, ...msg });
  // New storefront orders: a copy to the store so the team sees it in the inbox too
  if (kind === 'placed' && !to) {
    if (replyTo && replyTo.toLowerCase() !== email.toLowerCase()) {
      await mail.send({ to: replyTo, subject: `New order ${data.order.order_number} from ${data.order.customer_name}`, html: msg.html, text: msg.text });
    }
  }
  return result;
}

/** Fire-and-forget after the response (used by checkout and status changes). */
function queue(orderId, kind, note = null) {
  if (!KINDS.includes(kind)) return;
  mail.later(() => sendNow(orderId, kind, { note }));
}

module.exports = { queue, sendNow, render, KINDS };
