/**
 * Order emails to customers: one design, with the full order details in every email,
 * in English or Arabic (right-to-left) depending on the language the customer used at checkout.
 *
 *   placed     after checkout on the storefront (also a copy to the store's support email, in English)
 *   confirmed, packed, shipped, delivered, cancelled, returned, refunded, on_hold
 *              when an admin changes the status with "Email the customer" ticked
 *
 * Statuses not listed in COPY (processing, pending_payment, failed) send nothing.
 * Callers await queue(): email failures are logged and never break an order (see mail.later).
 */
const db = require('../config/db');
const mail = require('./mail.service');
const layout = require('./email-layout');
const { ensureOrderLang } = require('./schema-columns');

const { SITE, esc, button } = layout;
const { GOLD, INK, MUTED, LINE, PAPER } = layout.C;
const num = (n) => Number(n) || 0;

/** Wording per email and language. {n} = order number. */
const COPY = {
  placed: {
    en: { subject: 'Your order {n} is confirmed', title: 'Thank you for your order', body: 'Your order is confirmed and we are preparing it now. We will email you again when it is on its way.' },
    ar: { subject: 'تم تأكيد طلبك {n}', title: 'شكراً لطلبك', body: 'تم تأكيد طلبك ونعمل على تجهيزه الآن. سنراسلك مجدداً عندما يكون في الطريق إليك.' },
  },
  confirmed: {
    en: { subject: 'Your order {n} is confirmed', title: 'Your order is confirmed', body: 'We are preparing your order now. We will email you again when it is on its way.' },
    ar: { subject: 'تم تأكيد طلبك {n}', title: 'تم تأكيد طلبك', body: 'نعمل على تجهيز طلبك الآن. سنراسلك مجدداً عندما يكون في الطريق إليك.' },
  },
  packed: {
    en: { subject: 'Your order {n} is packed', title: 'Your order is packed', body: 'Your order has been carefully packed and will be handed to our courier shortly.' },
    ar: { subject: 'تم تغليف طلبك {n}', title: 'تم تغليف طلبك', body: 'تم تغليف طلبك بعناية وسيُسلَّم إلى شركة التوصيل قريباً.' },
  },
  shipped: {
    en: { subject: 'Your order {n} is on its way', title: 'Your order is on its way', body: 'Your order has left our atelier and is on its way to you.' },
    ar: { subject: 'طلبك {n} في الطريق إليك', title: 'طلبك في الطريق إليك', body: 'غادر طلبك مشغلنا وهو الآن في الطريق إليك.' },
  },
  delivered: {
    en: { subject: 'Your order {n} has been delivered', title: 'Your order has been delivered', body: 'We hope it brings you joy. If anything is not right, simply reply to this email.' },
    ar: { subject: 'تم تسليم طلبك {n}', title: 'تم تسليم طلبك', body: 'نتمنى أن ينال إعجابك. إذا كانت لديك أي ملاحظة، ما عليك سوى الرد على هذه الرسالة.' },
  },
  cancelled: {
    en: { subject: 'Your order {n} has been cancelled', title: 'Your order has been cancelled', body: 'Your order has been cancelled. If you did not ask for this, or would like to place it again, simply reply to this email and we will help.' },
    ar: { subject: 'تم إلغاء طلبك {n}', title: 'تم إلغاء طلبك', body: 'تم إلغاء طلبك. إذا لم تطلب ذلك، أو كنت ترغب في إعادة الطلب، ما عليك سوى الرد على هذه الرسالة وسنساعدك.' },
  },
  returned: {
    en: { subject: 'We have received your return for order {n}', title: 'Your return has been received', body: 'We have received the items you returned. If a refund is due, we will email you once it has been issued.' },
    ar: { subject: 'استلمنا المرتجع للطلب {n}', title: 'تم استلام المرتجع', body: 'استلمنا المنتجات التي أرجعتها. إذا كان هناك مبلغ مستحق، سنراسلك عند إصداره.' },
  },
  refunded: {
    en: { subject: 'Your refund for order {n}', title: 'Your refund has been issued', body: 'Your refund has been issued. Depending on your bank, it can take 5 to 10 working days to appear.' },
    ar: { subject: 'المبلغ المسترد لطلبك {n}', title: 'تم إصدار المبلغ المسترد', body: 'تم إصدار المبلغ المسترد. قد يستغرق ظهوره من 5 إلى 10 أيام عمل حسب البنك.' },
  },
  on_hold: {
    en: { subject: 'An update on your order {n}', title: 'Your order is on hold', body: 'Your order is briefly on hold while we check a detail. We will be in touch shortly, or simply reply to this email.' },
    ar: { subject: 'تحديث بخصوص طلبك {n}', title: 'طلبك معلّق مؤقتاً', body: 'طلبك معلّق لفترة قصيرة بينما نتحقق من أحد التفاصيل. سنتواصل معك قريباً، أو يمكنك الرد على هذه الرسالة.' },
  },
};

/** Labels used in every order email. */
const T = {
  en: {
    order: 'Order', dear: (n) => `Dear ${n},`, note: 'A note from us', view: 'View your order', courier: 'Courier', tracking: 'Tracking number',
    expected: 'Expected', track: 'Track your delivery', subtotal: 'Subtotal', discount: 'Discount', delivery: 'Delivery', free: 'Free',
    vat: 'VAT', total: 'Total', refunded: 'Refunded', qty: 'Qty', to: 'Delivering to', details: 'Order details', placed: 'Placed on',
    cod: (amt) => `Cash on delivery: ${amt} to pay when it arrives`,
    questions: 'Questions about your order? Simply reply to this email, or write to us on WhatsApp from',
    payment: { cash_on_delivery: 'Cash on delivery', credit_card: 'Card', apple_pay: 'Apple Pay', tabby: 'Tabby', tamara: 'Tamara', mada: 'Mada', knet: 'KNET', bank_transfer: 'Bank transfer', pos_terminal: 'Card in store' },
    locale: 'en-GB', there: 'there',
  },
  ar: {
    order: 'طلب', dear: (n) => `مرحباً ${n}،`, note: 'رسالة منا', view: 'عرض طلبك', courier: 'شركة التوصيل', tracking: 'رقم التتبع',
    expected: 'الوصول المتوقع', track: 'تتبع شحنتك', subtotal: 'المجموع الفرعي', discount: 'الخصم', delivery: 'التوصيل', free: 'مجاني',
    vat: 'ضريبة القيمة المضافة', total: 'الإجمالي', refunded: 'المبلغ المسترد', qty: 'الكمية', to: 'التوصيل إلى', details: 'تفاصيل الطلب', placed: 'تاريخ الطلب',
    cod: (amt) => `الدفع عند الاستلام: ${amt} تُدفع عند وصول الطلب`,
    questions: 'لأي استفسار عن طلبك، ما عليك سوى الرد على هذه الرسالة أو مراسلتنا عبر واتساب من',
    payment: { cash_on_delivery: 'الدفع عند الاستلام', credit_card: 'بطاقة', apple_pay: 'Apple Pay', tabby: 'تابي', tamara: 'تمارا', mada: 'مدى', knet: 'كي نت', bank_transfer: 'تحويل بنكي', pos_terminal: 'بطاقة في المتجر' },
    locale: 'ar-AE', there: '',
  },
};

const langOf = (order) => (order.customer_lang === 'ar' ? 'ar' : 'en');

async function loadOrder(orderId) {
  await ensureOrderLang().catch(() => {});
  const [order] = await db.query('SELECT * FROM orders WHERE id = ?', [orderId]);
  if (!order) return null;
  const items = await db.query(
    'SELECT product_name, product_name_ar, size_name, image_url, unit_price, quantity, line_total, is_bundle, bundle_items_snapshot FROM order_items WHERE order_id = ? ORDER BY id',
    [orderId]
  );
  let address = order.shipping_address;
  if (typeof address === 'string') { try { address = JSON.parse(address); } catch { address = null; } }
  return { order, items, address: address || {} };
}

/** Amount with currency; always left-to-right so "AED 50" never flips in Arabic. */
function money(order, n) {
  const v = num(n);
  return `<span dir="ltr">${esc(order.currency_code || 'AED')} ${v.toLocaleString('en-US', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 })}</span>`;
}
const moneyText = (order, n) => money(order, n).replace(/<[^>]+>/g, '');

const showSize = (s) => s && !/^(standard|set|default|one size)$/i.test(String(s).trim());

/** What is inside a set line: the chosen perfumes (with size) and the box, e.g. "Formula 7 (10ml), ... · White box". */
function setContents(i, ar) {
  let snap = i.bundle_items_snapshot;
  if (typeof snap === 'string') { try { snap = JSON.parse(snap); } catch { snap = null; } }
  if (!Array.isArray(snap) || !snap.length) return '';
  const name = (s) => (ar && s.name_ar) || s.name || '';
  const picks = snap.filter((s) => !s.box).map((s) => `${name(s)}${s.size ? ` (${s.size})` : ''}${Number(s.quantity) > 1 ? ` x${s.quantity}` : ''}`);
  const box = snap.find((s) => s.box);
  return [picks.join(ar ? '، ' : ', '), box ? name(box) : ''].filter(Boolean).join(' · ');
}

function itemsHtml(order, items, t, end) {
  const ar = t === T.ar;
  return items.map((i) => `
    <tr>
      <td style="padding:14px 0;border-bottom:1px solid ${LINE};width:64px;vertical-align:top">
        ${i.image_url ? `<img src="${esc(i.image_url)}" width="56" height="56" alt="" style="display:block;width:56px;height:56px;object-fit:cover;border-radius:6px;background:${PAPER}">` : ''}
      </td>
      <td style="padding:14px 12px;border-bottom:1px solid ${LINE};vertical-align:top;font-size:14px;color:${INK}">
        <div style="font-weight:600">${esc((ar && i.product_name_ar) || i.product_name)}</div>
        <div style="color:${MUTED};font-size:12px;margin-top:3px">${showSize(i.size_name) ? `<span dir="ltr">${esc(i.size_name)}</span> &middot; ` : ''}${t.qty} ${num(i.quantity)}</div>
        ${setContents(i, ar) ? `<div style="color:${MUTED};font-size:12px;margin-top:4px;line-height:1.5">${esc(setContents(i, ar))}</div>` : ''}
      </td>
      <td style="padding:14px 0;border-bottom:1px solid ${LINE};vertical-align:top;text-align:${end};font-size:14px;color:${INK};white-space:nowrap">${num(i.line_total) > 0 ? money(order, i.line_total) : t.free}</td>
    </tr>`).join('');
}

function totalsHtml(order, t, end) {
  const row = (label, value, strong) => `
    <tr>
      <td style="padding:5px 0;font-size:${strong ? 15 : 13}px;color:${strong ? INK : MUTED};${strong ? 'font-weight:700;' : ''}">${label}</td>
      <td style="padding:5px 0;font-size:${strong ? 15 : 13}px;color:${INK};text-align:${end};${strong ? 'font-weight:700;' : ''}">${value}</td>
    </tr>`;
  const rows = [row(t.subtotal, money(order, order.subtotal))];
  if (num(order.discount_amount) > 0) rows.push(row(t.discount, money(order, order.discount_amount).replace('<span dir="ltr">', '<span dir="ltr">&minus;')));
  rows.push(row(t.delivery, num(order.shipping_fee) > 0 ? money(order, order.shipping_fee) : t.free));
  if (num(order.tax_amount) > 0) rows.push(row(`${t.vat}${num(order.tax_percentage) ? ` (${num(order.tax_percentage)}%)` : ''}`, money(order, order.tax_amount)));
  rows.push(`<tr><td colspan="2" style="border-top:1px solid ${LINE};padding-top:6px"></td></tr>`);
  rows.push(row(t.total, money(order, order.total_amount), true));
  if (num(order.total_refunded) > 0) rows.push(row(t.refunded, money(order, order.total_refunded)));
  return rows.join('');
}

function trackingHtml(order, t) {
  if (!order.shipping_carrier && !order.tracking_number && !order.estimated_delivery_date) return '';
  const eta = order.estimated_delivery_date ? new Date(order.estimated_delivery_date).toLocaleDateString(t.locale, { weekday: 'long', day: 'numeric', month: 'long' }) : '';
  return `
    <tr><td style="padding:0 32px 8px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:${PAPER};border-radius:8px">
        <tr><td style="padding:16px 18px;font-size:13px;color:${INK};line-height:1.7">
          ${order.shipping_carrier ? `<div><span style="color:${MUTED}">${t.courier}</span>&nbsp; ${esc(order.shipping_carrier)}</div>` : ''}
          ${order.tracking_number ? `<div><span style="color:${MUTED}">${t.tracking}</span>&nbsp; <span dir="ltr">${esc(order.tracking_number)}</span></div>` : ''}
          ${eta ? `<div><span style="color:${MUTED}">${t.expected}</span>&nbsp; ${esc(eta)}</div>` : ''}
          ${order.tracking_url ? `<div style="margin-top:10px"><a href="${esc(order.tracking_url)}" style="display:inline-block;background:${INK};color:#fff;text-decoration:none;padding:10px 18px;border-radius:6px;font-size:13px">${t.track}</a></div>` : ''}
        </td></tr>
      </table>
    </td></tr>`;
}

/** Build one email. `lang` overrides the order's language (the store copy is always English). */
function render(kind, { order, items, address, support = '', note = '', lang }) {
  const L = lang || langOf(order);
  const t = T[L];
  const copy = COPY[kind][L];
  const rtl = L === 'ar';
  const end = rtl ? 'left' : 'right';
  const first = String(order.customer_name || '').trim().split(/\s+/)[0] || t.there;
  const placedOn = new Date(order.created_at).toLocaleDateString(t.locale, { day: 'numeric', month: 'long', year: 'numeric' });
  const cod = order.payment_method === 'cash_on_delivery';
  const due = num(order.total_amount) - num(order.total_paid);
  const payLine = cod && due > 0 && !['cancelled', 'refunded', 'returned', 'delivered'].includes(kind)
    ? esc(t.cod('\u0000')).replace('\u0000', money(order, due))
    : esc(t.payment[order.payment_method] || '');
  const addr = [address.address_line1, address.address_line2, address.city, address.state_province_emirate !== address.city ? address.state_province_emirate : null]
    .filter(Boolean).map(esc).join('<br>');
  const viewUrl = `${SITE}${rtl ? '/ar' : ''}/track?order=${encodeURIComponent(order.order_number)}`;
  const padStart = rtl ? 'padding-left' : 'padding-right';
  const padEnd = rtl ? 'padding-right' : 'padding-left';

  const rows = `
    <tr><td style="padding:30px 32px 8px">
      <div style="font-size:12px;letter-spacing:${rtl ? 0 : 2}px;color:${GOLD};text-transform:uppercase">${t.order} <span dir="ltr">${esc(order.order_number)}</span></div>
      <h1 style="margin:8px 0 12px;font-family:${rtl ? 'Tahoma,Arial,sans-serif' : "Georgia,'Times New Roman',serif"};font-weight:400;font-size:26px;line-height:1.35;color:${INK}">${esc(copy.title)}</h1>
      <p style="margin:0 0 6px;font-size:14px;line-height:1.8;color:${INK}">${esc(t.dear(first))}</p>
      <p style="margin:0 0 18px;font-size:14px;line-height:1.8;color:${INK}">${esc(copy.body)}</p>
      ${note ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 18px"><tr><td style="border-${rtl ? 'right' : 'left'}:3px solid ${GOLD};background:${PAPER};padding:14px 16px;font-size:14px;line-height:1.7;color:${INK}"><div style="font-size:11px;letter-spacing:${rtl ? 0 : 1.5}px;text-transform:uppercase;color:${MUTED};margin-bottom:4px">${t.note}</div>${esc(note).replace(/\n/g, '<br>')}</td></tr></table>` : ''}
      <div style="margin:0 0 18px">${button(viewUrl, t.view)}</div>
    </td></tr>
    ${kind === 'shipped' ? trackingHtml(order, t) : ''}
    <tr><td style="padding:12px 32px 0">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">${itemsHtml(order, items, t, end)}</table>
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:12px">${totalsHtml(order, t, end)}</table>
    </td></tr>
    <tr><td style="padding:22px 32px 8px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0">
        <tr>
          <td style="vertical-align:top;width:50%;${padStart}:10px;font-size:13px;line-height:1.7;color:${INK}">
            <div style="font-size:11px;letter-spacing:${rtl ? 0 : 1.5}px;text-transform:uppercase;color:${MUTED};margin-bottom:4px">${t.to}</div>
            ${esc(address.recipient_name || order.customer_name)}<br>${addr}<br><span dir="ltr">${esc(address.phone || order.customer_phone)}</span>
          </td>
          <td style="vertical-align:top;width:50%;${padEnd}:10px;font-size:13px;line-height:1.7;color:${INK}">
            <div style="font-size:11px;letter-spacing:${rtl ? 0 : 1.5}px;text-transform:uppercase;color:${MUTED};margin-bottom:4px">${t.details}</div>
            ${t.placed} ${esc(placedOn)}<br>${payLine}
          </td>
        </tr>
      </table>
    </td></tr>
    <tr><td style="padding:22px 32px 30px">
      <p style="margin:0;font-size:13px;line-height:1.8;color:${MUTED}">${t.questions} <a href="${SITE}${rtl ? '/ar' : ''}/contact" style="color:${GOLD}" dir="ltr">www.alaynaas.com/contact</a>.</p>
    </td></tr>`;
  const html = layout.page({ title: copy.title, preheader: copy.body, rows, support, lang: L });

  const text = [
    `${copy.title} (${t.order} ${order.order_number})`, '', t.dear(first), copy.body, '',
    ...(note ? [`${t.note}: ${note}`, ''] : []),
    ...items.map((i) => `${(rtl && i.product_name_ar) || i.product_name}${showSize(i.size_name) ? ` (${i.size_name})` : ''} x${num(i.quantity)}  ${moneyText(order, i.line_total)}${setContents(i, rtl) ? `\n   ${setContents(i, rtl)}` : ''}`),
    '', `${t.total}: ${moneyText(order, order.total_amount)}`,
    kind === 'shipped' && order.tracking_number ? `${t.tracking}: ${order.shipping_carrier || ''} ${order.tracking_number} ${order.tracking_url || ''}` : '',
    '', `${t.view}: ${viewUrl}`,
    `${t.questions} ${SITE}/contact`,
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
  const n = String(note || '').trim();
  const msg = render(kind, { ...data, support: replyTo, note: n });
  const result = await mail.send({ to: email, ...msg });
  // New storefront orders: a copy to the store (always English) so the team sees it in the inbox too
  if (kind === 'placed' && !to && replyTo && replyTo.toLowerCase() !== email.toLowerCase()) {
    const copy = langOf(data.order) === 'en' ? msg : render(kind, { ...data, support: replyTo, note: n, lang: 'en' });
    await mail.send({ to: replyTo, subject: `New order ${data.order.order_number} from ${data.order.customer_name}`, html: copy.html, text: copy.text });
  }
  return result;
}

/** Send safely (never throws); used by checkout and status changes, which await it. */
function queue(orderId, kind, note = null) {
  if (!KINDS.includes(kind)) return Promise.resolve();
  return mail.later(() => sendNow(orderId, kind, { note }));
}

module.exports = { queue, sendNow, render, KINDS };
